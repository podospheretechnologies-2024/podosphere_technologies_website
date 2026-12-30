import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import { CALL_PREVIEW, CALL_RINGS_MAX_MS } from '../../config/whatsapp-calls';
import { assignNew } from '../assign/assign-engine';
import { holdSdp, takeSdp } from './whatsapp-call.held';
import { callTag } from './whatsapp-call.log';
import { noteMissedCall } from './whatsapp-call.missed';
import { callState, type CallEnd, type NewCall } from './whatsapp-call.state';
import { tellMeta } from './whatsapp-call.over';
import { ringTargets } from './whatsapp-call.targets';
import { whatsappChatRepository } from './whatsapp-chat.repository';

const ID_WAIT_MS = 500;
/** The caller hears it ring meanwhile, so the team's rules get only this long to pick someone. */
const ASSIGN_WAIT_MS = 1_000;
const STAMP_EVERY_MS = 60 * 60 * 1000;

interface WebhookCall {
  id?: string;
  /** Left out when Meta may not share the number of someone with a username. */
  from?: string;
  from_user_id?: string;
  event?: string;
  /** USER_INITIATED | BUSINESS_INITIATED */
  direction?: string;
  timestamp?: string;
  session?: { sdp_type?: string; sdp?: string };
  /** Only when somebody answered. */
  start_time?: string;
  end_time?: string;
  duration?: number | string;
  /** COMPLETED | FAILED; Meta's own example has it as a list. */
  status?: string | string[];
  errors?: { code?: number; title?: string; message?: string }[];
  /** What we gave Meta with a call we started: the id of its row. Not in its `connect`. */
  biz_opaque_callback_data?: string;
}

interface CallStatusEvent {
  /** Of the call. */
  id?: string;
  type?: string;
  /** RINGING | ACCEPTED | REJECTED */
  status?: string;
  timestamp?: string;
  biz_opaque_callback_data?: string;
}

export interface CallWebhookValue {
  metadata?: { phone_number_id?: string };
  contacts?: { profile?: { name?: string; username?: string }; wa_id?: string; user_id?: string }[];
  calls?: WebhookCall[];
  statuses?: CallStatusEvent[];
  errors?: WebhookCall['errors'];
}

interface Line {
  organizationId: string;
  customerId: string | null;
  phoneNumberId: string;
  keepDays: number;
}

function dateOf(unixSeconds: string | undefined): Date | null {
  const value = Number(unixSeconds);
  return unixSeconds && Number.isFinite(value) ? new Date(value * 1000) : null;
}

/** Meta gives a start and a length only for a call that somebody answered. */
function talkedSeconds({ start_time, end_time, duration }: WebhookCall): number | null {
  const start = dateOf(start_time);
  if (!start) return null;
  const said = Number(duration);
  if (duration !== undefined && Number.isFinite(said)) return Math.round(said);
  return Math.max(0, Math.round(((dateOf(end_time) ?? start).getTime() - start.getTime()) / 1000));
}

function callerName({ contacts }: CallWebhookValue, waId: string): string | null {
  const contact =
    contacts?.find(({ wa_id, user_id }) => wa_id === waId || user_id === waId) ?? contacts?.[0];
  const profile = contact?.profile;
  return profile?.name || (profile?.username ? `@${profile.username}` : null);
}

/** The chat with the caller, with the call on top. Not as a message of theirs: see WhatsAppCall. */
function chatOf(line: Line, value: CallWebhookValue, waId: string, preview: string, at: Date) {
  return whatsappChatRepository.upsertConversation({
    organizationId: line.organizationId,
    customerId: line.customerId,
    waId,
    contactName: callerName(value, waId),
    preview,
    timestamp: at,
    inbound: false,
  });
}

async function assigneeOf(conversationId: string, customerId: string | null) {
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([
    assignNew({ kind: 'whatsapp', id: conversationId, customerId }),
    new Promise((resolve) => {
      timer = setTimeout(resolve, ASSIGN_WAIT_MS);
    }),
  ]);
  clearTimeout(timer);
  const chat = await prisma.whatsAppConversation.findUnique({
    where: { id: conversationId },
    select: { assigneeId: true },
  });
  return chat?.assigneeId ?? null;
}

const findCall = (metaCallId: string) =>
  prisma.whatsAppCall.findUnique({
    where: { metaCallId },
    select: { id: true, conversationId: true, answeredAt: true, direction: true },
  });

/**
 * A call we started. Its first event can come before we know Meta's id, so it is also found by the
 * id that we gave along.
 */
async function findOurs(
  line: Line,
  { id, biz_opaque_callback_data: ours }: { id: string; biz_opaque_callback_data?: string },
  { wait = true } = {}
) {
  const where = { phoneNumberId: line.phoneNumberId, direction: 'outbound' };
  const select = {
    id: true,
    organizationId: true,
    phoneNumberId: true,
    conversationId: true,
    status: true,
    answeredAt: true,
  } as const;
  const find = async () =>
    (await prisma.whatsAppCall.findFirst({ where: { ...where, metaCallId: id }, select })) ??
    (ours
      ? await prisma.whatsAppCall.findFirst({
          where: { ...where, id: ours, metaCallId: null },
          select,
        })
      : null);
  const known = await find();
  if (known) {
    await callState.named(known.id, id);
    return { ...known, metaCallId: id };
  }
  if (ours || !wait) return null;
  // Without our id in the event, Meta's answer with its id may still be on the way.
  await new Promise((resolve) => setTimeout(resolve, ID_WAIT_MS));
  const later = await find();
  return later && { ...later, metaCallId: id };
}

const LIVE = ['ringing', 'connecting', 'answered'];
/** How a call of ours ends here when Meta was perhaps not told. */
const GIVEN_UP = ['failed', 'missed'];

/** Meta says how the browser reaches the person we call. */
async function onOurConnect(line: Line, event: WebhookCall & { id: string }) {
  const sdp = event.session?.sdp;
  if (!sdp) {
    console.warn(`[wa-call] start of our call ${callTag(event.id)} without a session`);
    return;
  }
  let call = await findOurs(line, event);
  if (!call) {
    // Meta does not send it again, so it waits for its row; `start` looks here too.
    await holdSdp(event.id, sdp);
    call = await findOurs(line, event, { wait: false });
    if (!call) return;
    await takeSdp(event.id);
  }
  if (await callState.reachable(call.id, sdp)) return;
  // Given up here before Meta started it.
  if (!LIVE.includes(call.status)) await tellMeta(call, 'terminate');
}

async function onOurEnd(line: Line, event: WebhookCall & { id: string }, end: CallEnd) {
  const call = await findOurs(line, event);
  if (!call) {
    console.warn(`[wa-call] end of our call ${callTag(event.id)} without a row`);
    return;
  }
  const failed = [event.status].flat().at(-1) === 'FAILED';
  await callState.finish(call, { ...end, otherwise: failed ? 'failed' : 'missed' });
  if (end.durationSec !== null) {
    await whatsappChatRepository.opensWindow(
      call.conversationId,
      new Date(end.at.getTime() - end.durationSec * 1000)
    );
  }
}

/** They took our call, or did not want it. */
async function onStatus(line: Line, event: CallStatusEvent & { id: string }) {
  const { status } = event;
  if (status !== 'RINGING' && status !== 'ACCEPTED' && status !== 'REJECTED') return;
  const call = await findOurs(line, event);
  if (!call) return;
  if (status !== 'REJECTED' && GIVEN_UP.includes(call.status)) {
    // Meta started it although its answer never reached us. They must not talk to nobody.
    await tellMeta(call, 'terminate');
    return;
  }
  if (status === 'RINGING') return;
  if (status === 'REJECTED') {
    await callState.giveUp(call.id, 'declined');
    return;
  }
  const at = dateOf(event.timestamp) ?? new Date();
  if (await callState.picked(call.id, at)) {
    await whatsappChatRepository.opensWindow(call.conversationId, at);
  }
}

type Json = Record<string, unknown> | undefined;

/** Meta's pages do not agree on where the id of the file is, so every place they name is tried. */
function mediaId(event: Json, names: string[]): string | null {
  const child = (node: Json, name: string) => {
    const value = node?.[name];
    return typeof value === 'object' && value !== null ? (value as Json) : undefined;
  };
  const places = [event, ...names.map((name) => child(event, name))];
  for (const place of places) {
    for (const file of [child(place, 'audio'), child(place, 'document')]) {
      if (typeof file?.id === 'string') return file.id;
    }
  }
  return null;
}

const FILE_EVENTS: Record<string, { kind: 'recording' | 'transcript'; names: string[] }> = {
  call_recording_available: { kind: 'recording', names: ['call_recording', 'recording'] },
  call_transcription_available: {
    kind: 'transcript',
    names: ['call_transcript', 'call_transcription', 'transcript', 'transcription'],
  },
};

/** A recording or a transcript is ready at Meta. The job fetches it. */
async function onFile(
  line: Line,
  call: WebhookCall & { id: string },
  { kind, names }: (typeof FILE_EVENTS)[string]
) {
  const id = mediaId(call as unknown as Json, names);
  if (!id) {
    console.warn(
      `[wa-call] ${call.event} without a file; it has: ${Object.keys(call).sort().join(', ')}`
    );
    return;
  }
  const where = { metaCallId: call.id, phoneNumberId: line.phoneNumberId };
  const next = { nextFetchAt: new Date(), fetchTries: 0 };
  // Only what we asked for, and only once: the event can come again.
  const { count } =
    kind === 'recording'
      ? await prisma.whatsAppCall.updateMany({
          where: { ...where, recordingAsked: true, recordingState: null },
          data: { recordingState: 'pending', recordingMediaId: id, ...next },
        })
      : await prisma.whatsAppCall.updateMany({
          where: { ...where, transcriptAsked: true, transcriptState: null },
          data: { transcriptState: 'pending', transcriptMediaId: id, ...next },
        });
  if (count === 0) console.warn(`[wa-call] ${call.event} for a call that did not wait for it`);
}

async function onConnect(line: Line, value: CallWebhookValue, call: WebhookCall & { id: string }) {
  const waId = call.from || call.from_user_id;
  const remoteSdp = call.session?.sdp;
  if (!waId || !remoteSdp) {
    console.warn(`[wa-call] call without ${waId ? 'a session' : 'a caller'}; not shown`);
    return;
  }
  const startedAt = dateOf(call.timestamp) ?? new Date();
  // Meta sends an event again when we were down. Nobody waits on that line any more.
  if (Date.now() - startedAt.getTime() > CALL_RINGS_MAX_MS) return;
  if (await findCall(call.id)) return;

  const chat = await chatOf(line, value, waId, CALL_PREVIEW.incoming, startedAt);
  await whatsappChatRepository.opensWindow(chat.id, startedAt);
  const assigneeId = await assigneeOf(chat.id, line.customerId);
  await callState.ring(
    { ...line, conversationId: chat.id, metaCallId: call.id, startedAt, remoteSdp },
    await ringTargets({ ...line, assigneeId })
  );
}

async function finish(metaCallId: string, end: CallEnd): Promise<boolean> {
  const known = await findCall(metaCallId);
  if (!known) return false;
  if ((await callState.finish(known, end)) === 'missed') await noteMissedCall(known.conversationId);
  return true;
}

async function onTerminate(
  line: Line,
  value: CallWebhookValue,
  call: WebhookCall & { id: string },
  storeUnknown: boolean
) {
  const at = dateOf(call.end_time) ?? dateOf(call.timestamp) ?? new Date();
  const problem = (call.errors ?? value.errors)?.[0];
  const end: CallEnd = {
    at,
    durationSec: talkedSeconds(call),
    error: problem
      ? `Meta ${problem.code ?? ''}: ${problem.message || problem.title || 'call failed'}`.slice(
          0,
          191
        )
      : null,
  };
  if (call.direction === 'BUSINESS_INITIATED') return await onOurEnd(line, call, end);
  if (await finish(call.id, end)) return;

  const waId = call.from || call.from_user_id;
  if (!waId || !storeUnknown) return;
  const missed = end.durationSec === null;
  const preview = missed ? CALL_PREVIEW.missed : CALL_PREVIEW.incoming;
  const chat = await chatOf(line, value, waId, preview, at);
  await whatsappChatRepository.opensWindow(chat.id, dateOf(call.start_time) ?? at);
  const stored: NewCall = {
    ...line,
    conversationId: chat.id,
    metaCallId: call.id,
    startedAt: dateOf(call.start_time) ?? at,
  };
  if (await callState.storeOver(stored, end)) {
    if (missed) await noteMissedCall(chat.id);
  } else {
    // Its start was stored in between.
    await finish(call.id, end);
  }
}

export const whatsappCallWebhook = {
  /** Call events of one number. Events can come twice, and in any order. */
  async handle(value: CallWebhookValue): Promise<void> {
    const phoneNumberId = value.metadata?.phone_number_id;
    if (!phoneNumberId) return;
    const [number, crm] = await Promise.all([
      prisma.socialWhatsAppConnection.findUnique({
        where: { phoneNumberId },
        select: {
          id: true,
          organizationId: true,
          customerId: true,
          callsEnabled: true,
          callsKeepDays: true,
        },
      }),
      prisma.socialPodoCrmWhatsAppSync.findFirst({
        where: { phoneNumberId },
        select: { organizationId: true },
      }),
    ]);
    if (!number || crm) return;
    await prisma.socialWhatsAppConnection.updateMany({
      where: {
        id: number.id,
        OR: [
          { callsWebhookAt: null },
          { callsWebhookAt: { lt: new Date(Date.now() - STAMP_EVERY_MS) } },
        ],
      },
      data: { callsWebhookAt: new Date() },
    });

    const { organizationId, customerId, callsEnabled, callsKeepDays: keepDays } = number;
    const line: Line = { organizationId, customerId, phoneNumberId, keepDays };
    for (const call of value.calls ?? []) {
      if (!call.id) continue;
      const known = { ...call, id: call.id };
      try {
        // Switched off: only a call that was there before still ends.
        const file = FILE_EVENTS[call.event ?? ''];
        if (file) await onFile(line, known, file);
        else if (call.event === 'terminate') await onTerminate(line, value, known, callsEnabled);
        else if (call.event !== 'connect') continue;
        else if (call.direction === 'BUSINESS_INITIATED') await onOurConnect(line, known);
        else if (callsEnabled) await onConnect(line, value, known);
      } catch (error) {
        console.error(
          `[wa-call] could not handle ${call.event} of call ${callTag(call.id)}`,
          error
        );
      }
    }
    for (const status of value.statuses ?? []) {
      if (!status.id) continue;
      try {
        await onStatus(line, { ...status, id: status.id });
      } catch (error) {
        console.error(
          `[wa-call] could not handle ${status.status} of call ${callTag(status.id)}`,
          error
        );
      }
    }
  },
};

import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import { CALL_RINGS_MAX_MS } from '../../config/whatsapp-calls';
import { assignNew } from '../assign/assign-engine';
import { noteMissedCall } from './whatsapp-call.missed';
import { callState, type CallEnd, type NewCall } from './whatsapp-call.state';
import { ringTargets } from './whatsapp-call.targets';
import { whatsappChatRepository } from './whatsapp-chat.repository';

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
  errors?: { code?: number; title?: string; message?: string }[];
}

export interface CallWebhookValue {
  metadata?: { phone_number_id?: string };
  contacts?: { profile?: { name?: string; username?: string }; wa_id?: string; user_id?: string }[];
  calls?: WebhookCall[];
  errors?: WebhookCall['errors'];
}

interface Line {
  organizationId: string;
  customerId: string | null;
  phoneNumberId: string;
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
    select: { id: true, conversationId: true, answeredAt: true },
  });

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

  const chat = await chatOf(line, value, waId, 'Incoming call', startedAt);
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
  if (await finish(call.id, end)) return;

  const waId = call.from || call.from_user_id;
  if (!waId || !storeUnknown) return;
  const missed = end.durationSec === null;
  const chat = await chatOf(line, value, waId, missed ? 'Missed call' : 'Incoming call', at);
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
        select: { id: true, organizationId: true, customerId: true, callsEnabled: true },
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

    const { organizationId, customerId, callsEnabled } = number;
    const line: Line = { organizationId, customerId, phoneNumberId };
    for (const call of value.calls ?? []) {
      if (!call.id || call.direction === 'BUSINESS_INITIATED') continue;
      const known = { ...call, id: call.id };
      try {
        // Switched off: only a call that was there before still ends.
        if (call.event === 'terminate') await onTerminate(line, value, known, callsEnabled);
        else if (call.event === 'connect' && callsEnabled) await onConnect(line, value, known);
      } catch (error) {
        console.error(`[wa-call] could not handle ${call.event} of call ${call.id}`, error);
      }
    }
  },
};

import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import { UNASSIGNED_CLIENT_SCOPE } from '@/shared/config/client-scope';
import { getAccess } from '@/shared/server/access';
import { getClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import { ownedWhere } from '@/shared/server/own-scope';
import { CALL_QUESTION, CALL_RINGS_MAX_MS, type CallLanguage } from '../../config/whatsapp-calls';
import { whatsAppNumberLabel } from '../../config/whatsapp';
import type {
  CallBeat,
  CallPermissionAnswer,
  CallTranscript,
  ClaimedCall,
  RingingCall,
  WhatsAppCallStatus,
} from '../../types/whatsapp-calls';
import { assertMayWrite } from './own-chat';
import { captureFor, withCapture } from './whatsapp-call.capture';
import { dropCallFiles } from './whatsapp-call.files';
import {
  callAction,
  callErrorText,
  callPermission,
  isClearNo,
  startCall,
  type CallPermission,
} from './whatsapp-call.graph';
import { numberToCallFrom } from './whatsapp-call.number';
import { tellMeta } from './whatsapp-call.over';
import { markHere } from './whatsapp-call.presence';
import { takeSdp } from './whatsapp-call.held';
import { callState } from './whatsapp-call.state';
import { whatsappChatRepository } from './whatsapp-chat.repository';
import { numberCredentials, whatsappService } from './whatsapp.service';

const HUNG_UP = 'The caller hung up.';
const NOT_CONNECTED = 'The number of this call is not connected here now.';

/**
 * A call that this person may open: with the inbox right on its client, and its chat in their sight.
 * The client on screen can be another one, so the call says which client is meant.
 */
async function openCall(id: string) {
  const found = await prisma.whatsAppCall.findUnique({
    where: { id },
    select: { conversation: { select: { customerId: true } } },
  });
  if (!found) throw new HttpError(404, 'Call not found');
  const scope = await getClientScope(
    'inbox',
    found.conversation.customerId ?? UNASSIGNED_CLIENT_SCOPE
  );
  const call = await prisma.whatsAppCall.findFirst({
    where: { id, conversation: ownedWhere(scope, 'whatsapp') },
  });
  if (!call) throw new HttpError(404, 'Call not found');
  return call;
}

/** A chat that this person may call from, with the number that the call goes out from. */
async function openChatToCall(conversationId: string) {
  const found = await prisma.whatsAppConversation.findUnique({
    where: { id: conversationId },
    select: { customerId: true },
  });
  if (!found) throw new HttpError(404, 'Conversation not found');
  const { user } = await getAccess();
  const scope = await getClientScope('inbox', found.customerId ?? UNASSIGNED_CLIENT_SCOPE);
  const chat = await prisma.whatsAppConversation.findFirst({
    where: ownedWhere(scope, 'whatsapp', { id: conversationId }),
  });
  if (!chat) throw new HttpError(404, 'Conversation not found');
  await assertMayWrite(scope, { customerId: chat.customerId, waId: chat.waId });
  const number = await numberToCallFrom(chat);
  if (!number) throw new HttpError(422, 'Calls to customers are switched off for this number.');
  const creds = await numberCredentials(number.organizationId, number.phoneNumberId);
  if (!creds) throw new HttpError(422, NOT_CONNECTED);
  return { user, chat, number, creds };
}

async function permissionOf(
  creds: Parameters<typeof callPermission>[0],
  waId: string
): Promise<CallPermission> {
  try {
    return await callPermission(creds, waId);
  } catch (error) {
    throw new HttpError(502, callErrorText(error));
  }
}

const NOT_NOW =
  'WhatsApp does not allow a call to this person now. They have not said yes, and can be asked once a day and twice a week. They can always call you.';

/** The call, for someone whose screen it rings on. */
async function ringingFor(id: string) {
  const { user } = await getAccess();
  const call = await openCall(id);
  const ring = await prisma.whatsAppCallRing.findFirst({
    where: { callId: id, userId: user.id },
    select: { id: true },
  });
  if (!ring) throw new HttpError(404, 'Call not found');
  return { call, userId: user.id };
}

/**
 * The call this person is in. Whoever is on the line can always end it, also when the chat was given
 * to someone else meanwhile.
 */
async function ownCall(id: string) {
  const { user, organization } = await getAccess();
  const call = await prisma.whatsAppCall.findFirst({
    where: {
      id,
      organizationId: organization.id,
      OR: [{ answeredById: user.id }, { startedById: user.id }],
    },
  });
  return { call, userId: user.id };
}

/** Why Answer came too late. */
async function tooLate(id: string, userId: string): Promise<HttpError> {
  const call = await prisma.whatsAppCall.findFirst({
    where: { id },
    select: { status: true, answeredById: true, answeredBy: { select: { name: true } } },
  });
  const taken = call?.status === 'connecting' || call?.status === 'answered';
  if (!taken) return new HttpError(409, HUNG_UP);
  return new HttpError(
    409,
    call.answeredById === userId
      ? 'You answered it in another tab.'
      : `${call.answeredBy?.name ?? 'Someone else'} took this call.`
  );
}

export const whatsappCallService = {
  /** Calls that ring on this person's screen now. Asked every few seconds by every open page. */
  async ringing(): Promise<RingingCall[]> {
    const { user } = await getAccess();
    markHere(user.id);
    const now = Date.now();
    const rows = await prisma.whatsAppCallRing.findMany({
      where: {
        userId: user.id,
        state: 'ringing',
        ringAt: { lte: new Date(now) },
        call: { status: 'ringing', startedAt: { gte: new Date(now - CALL_RINGS_MAX_MS) } },
      },
      select: {
        call: {
          select: {
            id: true,
            startedAt: true,
            customer: { select: { name: true } },
            conversation: { select: { contactName: true, waId: true } },
          },
        },
      },
    });
    return rows
      .map(({ call }) => ({
        id: call.id,
        name: call.conversation.contactName || whatsAppNumberLabel(call.conversation.waId),
        clientName: call.customer?.name ?? null,
        startedAt: call.startedAt.toISOString(),
      }))
      .sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  },

  /** Answer was pressed: nobody else can take it now. */
  async claim(id: string): Promise<ClaimedCall> {
    const { call, userId } = await ringingFor(id);
    if (!call.remoteSdp || !(await callState.claim(id, userId))) throw await tooLate(id, userId);
    return { id, offer: call.remoteSdp };
  },

  /** Their browser is ready, so Meta connects it. */
  async answer(id: string, sdp: string): Promise<{ status: WhatsAppCallStatus }> {
    const { call, userId } = await ringingFor(id);
    if (!(await callState.asking(id, userId))) throw await tooLate(id, userId);
    let accepted;
    try {
      const [creds, number] = await Promise.all([
        numberCredentials(call.organizationId, call.phoneNumberId),
        prisma.socialWhatsAppConnection.findUnique({
          where: { phoneNumberId: call.phoneNumberId },
        }),
      ]);
      if (!creds || !number) throw new HttpError(422, NOT_CONNECTED);
      accepted = await withCapture(captureFor(number), (capture) =>
        callAction(creds, {
          action: 'accept',
          call_id: call.metaCallId!,
          session: { sdp_type: 'answer', sdp },
          ...capture,
        })
      );
    } catch (error) {
      if (error instanceof HttpError || isClearNo(error)) {
        await callState.refused(id, userId);
        throw error instanceof HttpError ? error : new HttpError(502, callErrorText(error));
      }
      // Meta may have connected the caller to nobody.
      await callState.fail(id, userId, 'No clear answer from Meta');
      await tellMeta(call, 'terminate');
      throw new HttpError(502, callErrorText(error));
    }
    const { asked, note } = accepted;
    if (!(await callState.answered(id, userId, { ...asked, error: note }))) {
      await tellMeta(call, 'terminate');
      throw new HttpError(409, HUNG_UP);
    }
    return { status: 'answered' };
  },

  /** No microphone, or they changed their mind: it rings on for the others. */
  async release(id: string): Promise<void> {
    const { call, userId } = await ownCall(id);
    if (call) await callState.release(id, userId);
  },

  /** Stops ringing for this person; for everyone when nobody is left, or with `all`. */
  async decline(id: string, all: boolean): Promise<void> {
    const { call, userId } = await ringingFor(id);
    await prisma.whatsAppCallRing.updateMany({
      where: { callId: id, userId },
      data: { state: 'declined' },
    });
    // No use in waiting longer for the person who just said no.
    const now = new Date();
    await prisma.whatsAppCallRing.updateMany({
      where: { callId: id, state: 'ringing', ringAt: { gt: now } },
      data: { ringAt: now },
    });
    const left = await prisma.whatsAppCallRing.count({ where: { callId: id, state: 'ringing' } });
    if ((all || left === 0) && (await callState.decline(id))) await tellMeta(call, 'reject');
  },

  /** Whether the person of a chat can be called now. Asks Meta, so only when someone wants to. */
  async permission(conversationId: string): Promise<CallPermissionAnswer> {
    const { chat, number, creds } = await openChatToCall(conversationId);
    const { canCall, canAsk } = await permissionOf(creds, chat.waId);
    if (canCall) return { state: 'allowed', text: null };
    if (canAsk) {
      return { state: 'ask', text: CALL_QUESTION[number.callsLanguage as CallLanguage] };
    }
    return { state: 'no', text: NOT_NOW };
  },

  /** Asks them, in the chat, whether the number may call them. */
  async askPermission(conversationId: string): Promise<void> {
    const { user, chat, number, creds } = await openChatToCall(conversationId);
    const { canCall, canAsk } = await permissionOf(creds, chat.waId);
    if (canCall) throw new HttpError(409, 'They have said yes already. You can call them now.');
    if (!canAsk) throw new HttpError(422, NOT_NOW);
    await whatsappService.askToCall(
      creds,
      chat,
      CALL_QUESTION[number.callsLanguage as CallLanguage],
      user.name
    );
  },

  /** Calls the person of a chat. Meta charges for it. */
  async start(conversationId: string, sdp: string): Promise<{ id: string }> {
    const { user, chat, number, creds } = await openChatToCall(conversationId);
    const live = await prisma.whatsAppCall.findFirst({
      where: { conversationId, status: { in: ['ringing', 'connecting', 'answered'] } },
      select: { id: true },
    });
    if (live) throw new HttpError(409, 'There is a call with this person already.');
    if (!(await permissionOf(creds, chat.waId)).canCall) {
      throw new HttpError(422, 'They have not allowed calls from this number yet. Ask them first.');
    }
    const id = await callState.start({
      organizationId: chat.organizationId,
      customerId: chat.customerId,
      conversationId,
      phoneNumberId: number.phoneNumberId,
      startedById: user.id,
      keepDays: number.callsKeepDays,
    });
    let started;
    try {
      started = await withCapture(captureFor(number), (capture) =>
        startCall(creds, { to: chat.waId, sdp, reference: id, capture })
      );
    } catch (error) {
      const text = callErrorText(error);
      // Its first event with our id ends the call at Meta when Meta did start it after all.
      await callState.giveUp(id, 'failed', text);
      throw new HttpError(502, text);
    }
    const { result: metaCallId, asked, note } = started;
    await callState.named(id, metaCallId);
    // Meta can say how it connects before we know its id.
    const early = await takeSdp(metaCallId);
    if (early) await callState.reachable(id, early);
    await prisma.whatsAppCall.updateMany({ where: { id }, data: { ...asked, error: note } });
    await whatsappChatRepository.addOutgoingCall(conversationId, new Date());
    const now = await prisma.whatsAppCall.findUnique({ where: { id }, select: { status: true } });
    // They hung up while Meta was still starting it.
    if (now?.status === 'missed') await tellMeta({ ...creds, metaCallId }, 'terminate');
    return { id };
  },

  /** The browser in the call is still there. Says whether the call is too. */
  async beat(id: string): Promise<CallBeat> {
    const { call } = await ownCall(id);
    if (!call) throw new HttpError(404, 'Call not found');
    await prisma.whatsAppCall.updateMany({
      where: {
        id,
        OR: [{ status: 'answered' }, { status: 'ringing', direction: 'outbound' }],
      },
      data: { heartbeatAt: new Date() },
    });
    return {
      status: call.status as WhatsAppCallStatus,
      answer: call.direction === 'outbound' ? call.remoteSdp : null,
    };
  },

  /**
   * Hang up, or the page was closed. Only for the person on the line: a late request from someone who
   * lost the call to a colleague must not end it for them.
   */
  async end(id: string): Promise<void> {
    const { call, userId } = await ownCall(id);
    if (!call) throw new HttpError(404, 'Call not found');
    if (await callState.release(id, userId)) return;
    if (
      (await callState.fail(id, userId, 'The page was closed while the call connected')) ||
      (await callState.giveUp(id, 'missed')) ||
      (await callState.hangUp(call))
    ) {
      await tellMeta(call, 'terminate');
    }
  },

  /** The recording's place in the storage, for someone who may see the chat. */
  async recording(id: string): Promise<{ key: string; mimeType: string; startedAt: Date }> {
    const { recordingKey, recordingState, recordingMime, startedAt } = await openCall(id);
    if (recordingState !== 'stored' || !recordingKey) {
      throw new HttpError(404, 'There is no recording of this call');
    }
    return { key: recordingKey, mimeType: recordingMime ?? 'audio/ogg', startedAt };
  },

  async transcript(id: string): Promise<CallTranscript> {
    const { transcript, transcriptState, transcriptLang } = await openCall(id);
    if (transcriptState !== 'stored' || transcript === null) {
      throw new HttpError(404, 'There is no transcript of this call');
    }
    return { text: transcript, language: transcriptLang };
  },

  /** Removes the recording, the transcript and the summary. The route lets only admins do this. */
  async deleteFiles(id: string): Promise<void> {
    await openCall(id);
    await dropCallFiles(id, { summaryToo: true });
  },
};

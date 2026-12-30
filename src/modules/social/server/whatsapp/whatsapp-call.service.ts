import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import { UNASSIGNED_CLIENT_SCOPE } from '@/shared/config/client-scope';
import { getAccess } from '@/shared/server/access';
import { getClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import { ownedWhere } from '@/shared/server/own-scope';
import { CALL_RINGS_MAX_MS } from '../../config/whatsapp-calls';
import { whatsAppNumberLabel } from '../../config/whatsapp';
import type { ClaimedCall, RingingCall, WhatsAppCallStatus } from '../../types/whatsapp-calls';
import { callAction, callErrorText, isClearNo } from './whatsapp-call.graph';
import { tellMeta } from './whatsapp-call.over';
import { callState } from './whatsapp-call.state';
import { numberCredentials } from './whatsapp.service';

const HUNG_UP = 'The caller hung up.';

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
    if (!(await callState.keep(id, userId))) throw await tooLate(id, userId);
    try {
      const number = await numberCredentials(call.organizationId, call.phoneNumberId);
      if (!number) throw new HttpError(422, 'The number of this call is not connected here now.');
      await callAction(number, {
        action: 'accept',
        call_id: call.metaCallId!,
        session: { sdp_type: 'answer', sdp },
      });
    } catch (error) {
      if (error instanceof HttpError || isClearNo(error)) {
        await callState.release(id, userId);
        throw error instanceof HttpError ? error : new HttpError(502, callErrorText(error));
      }
      // Meta may have connected the caller to nobody.
      await callState.fail(id, userId, 'No clear answer from Meta');
      await tellMeta(call, 'terminate');
      throw new HttpError(502, callErrorText(error));
    }
    if (!(await callState.answered(id, userId))) {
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

  /** The browser in the call is still there. Says whether the call is too. */
  async beat(id: string): Promise<{ status: WhatsAppCallStatus }> {
    const { call } = await ownCall(id);
    if (!call) throw new HttpError(404, 'Call not found');
    await prisma.whatsAppCall.updateMany({
      where: { id, status: 'answered' },
      data: { heartbeatAt: new Date() },
    });
    return { status: call.status as WhatsAppCallStatus };
  },

  /** Hang up, or the page was closed. Owners and admins may end any call. */
  async end(id: string): Promise<void> {
    const own = await ownCall(id);
    if (own.call && (await callState.release(id, own.userId))) return;
    let { call } = own;
    if (!call) {
      const { role } = await getAccess();
      if (role === 'MEMBER') throw new HttpError(404, 'Call not found');
      call = await openCall(id);
    }
    if (await callState.hangUp(call)) await tellMeta(call, 'terminate');
  },
};

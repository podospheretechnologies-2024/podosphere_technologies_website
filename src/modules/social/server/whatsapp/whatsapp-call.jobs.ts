import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import {
  CALL_CONNECT_MAX_MS,
  CALL_RINGS_MAX_MS,
  CALL_SILENT_MAX_MS,
} from '../../config/whatsapp-calls';
import { noteMissedCall } from './whatsapp-call.missed';
import { tellMeta } from './whatsapp-call.over';
import { callState } from './whatsapp-call.state';

const BATCH = 100;

/** Ends what a closed browser or a lost event of Meta left open. */
export async function sweepCalls(now = new Date()) {
  const ago = (ms: number) => new Date(now.getTime() - ms);
  const released = await callState.releaseStale(ago(CALL_CONNECT_MAX_MS));

  const rang = await prisma.whatsAppCall.findMany({
    where: { status: 'ringing', direction: 'inbound', startedAt: { lt: ago(CALL_RINGS_MAX_MS) } },
    select: { id: true, conversationId: true, answeredAt: true },
    take: BATCH,
  });
  let missed = 0;
  for (const call of rang) {
    if ((await callState.finish(call, { at: now, durationSec: null })) !== 'missed') continue;
    missed += 1;
    await noteMissedCall(call.conversationId);
  }

  const silent = await prisma.whatsAppCall.findMany({
    where: { status: 'answered', heartbeatAt: { lt: ago(CALL_SILENT_MAX_MS) } },
    select: {
      id: true,
      organizationId: true,
      phoneNumberId: true,
      metaCallId: true,
      answeredAt: true,
      heartbeatAt: true,
    },
    take: BATCH,
  });
  let ended = 0;
  for (const call of silent) {
    // They were gone from the last sign of life on.
    if (!(await callState.hangUp(call, call.heartbeatAt ?? now))) continue;
    ended += 1;
    await tellMeta(call, 'terminate');
  }
  return { released, missed, ended };
}

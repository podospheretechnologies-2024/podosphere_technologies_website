import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import {
  CALL_CONNECT_MAX_MS,
  CALL_KEEP_DAYS,
  CALL_RINGS_MAX_MS,
  CALL_SILENT_MAX_MS,
} from '../../config/whatsapp-calls';
import { dropCallFiles } from './whatsapp-call.files';
import { noteMissedCall } from './whatsapp-call.missed';
import { tellMeta } from './whatsapp-call.over';
import { callState } from './whatsapp-call.state';

const BATCH = 100;
/** For each number and day. */
const CLEAN_UP_BATCH = 1_000;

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

  // Calls of ours: the browser went away while it rang, or Meta never said how it went.
  const calling = await prisma.whatsAppCall.findMany({
    where: {
      status: 'ringing',
      direction: 'outbound',
      OR: [
        { startedAt: { lt: ago(CALL_RINGS_MAX_MS) } },
        { heartbeatAt: { lt: ago(CALL_SILENT_MAX_MS) } },
      ],
    },
    select: { id: true, organizationId: true, phoneNumberId: true, metaCallId: true },
    take: BATCH,
  });
  let ended = 0;
  for (const call of calling) {
    if (!(await callState.giveUp(call.id, call.metaCallId ? 'missed' : 'failed'))) continue;
    ended += 1;
    await tellMeta(call, 'terminate');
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
  for (const call of silent) {
    // They were gone from the last sign of life on.
    if (!(await callState.hangUp(call, call.heartbeatAt ?? now))) continue;
    ended += 1;
    await tellMeta(call, 'terminate');
  }
  return { released, missed, ended };
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Removes recordings and transcripts that are older than the days set for their number. */
export async function cleanUpCallFiles(now = new Date()): Promise<{ removed: number }> {
  const numbers = await prisma.socialWhatsAppConnection.findMany({
    select: { phoneNumberId: true, callsKeepDays: true },
  });
  const groups = [
    ...numbers.map(({ phoneNumberId, callsKeepDays }) => ({
      phoneNumberId: { in: [phoneNumberId] },
      days: callsKeepDays,
    })),
    // Numbers that are not connected any more.
    {
      phoneNumberId: { notIn: numbers.map(({ phoneNumberId }) => phoneNumberId) },
      days: CALL_KEEP_DAYS.default,
    },
  ];
  let removed = 0;
  for (const { phoneNumberId, days } of groups) {
    const old = await prisma.whatsAppCall.findMany({
      where: {
        phoneNumberId,
        startedAt: { lt: new Date(now.getTime() - days * DAY_MS) },
        OR: [{ recordingState: 'stored' }, { transcriptState: 'stored' }],
      },
      select: { id: true },
      take: CLEAN_UP_BATCH,
    });
    for (const { id } of old) {
      try {
        await dropCallFiles(id, { summaryToo: false });
        removed += 1;
      } catch (error) {
        console.error(`[wa-call] files of call ${id} not removed, tried again tomorrow`, error);
      }
    }
  }
  return { removed };
}

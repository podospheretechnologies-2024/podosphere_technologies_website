import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import {
  CALL_ACCEPT_MAX_MS,
  CALL_CONNECT_MAX_MS,
  CALL_RINGS_MAX_MS,
  CALL_SILENT_MAX_MS,
} from '../../config/whatsapp-calls';
import { dropCallFiles } from './whatsapp-call.files';
import { noteMissedCall } from './whatsapp-call.missed';
import { tellMeta } from './whatsapp-call.over';
import { callState } from './whatsapp-call.state';

const BATCH = 100;
/** For each number of days to keep, every day. */
const CLEAN_UP_BATCH = 1_000;

/** Ends what a closed browser or a lost event of Meta left open. */
export async function sweepCalls(now = new Date()) {
  const ago = (ms: number) => new Date(now.getTime() - ms);
  const released = await callState.releaseStale(ago(CALL_CONNECT_MAX_MS));

  // Meta was asked to connect them and nobody heard how it went: the caller may listen to silence.
  let ended = 0;
  const asked = await prisma.whatsAppCall.findMany({
    where: { status: 'connecting', acceptSentAt: { lt: ago(CALL_ACCEPT_MAX_MS) } },
    select: { id: true, organizationId: true, phoneNumberId: true, metaCallId: true },
    take: BATCH,
  });
  for (const call of asked) {
    if (!(await callState.failStale(call.id, ago(CALL_ACCEPT_MAX_MS)))) continue;
    ended += 1;
    await tellMeta(call, 'terminate');
  }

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
  const gone = {
    OR: [
      { startedAt: { lt: ago(CALL_RINGS_MAX_MS) } },
      { heartbeatAt: { lt: ago(CALL_SILENT_MAX_MS) } },
    ],
  };
  const calling = await prisma.whatsAppCall.findMany({
    where: { status: 'ringing', direction: 'outbound', ...gone },
    select: { id: true, organizationId: true, phoneNumberId: true, metaCallId: true },
    take: BATCH,
  });
  for (const call of calling) {
    // Telling Meta takes seconds for each, and by now the browser may be back.
    if (!(await callState.giveUp(call.id, call.metaCallId ? 'missed' : 'failed', null, gone))) {
      continue;
    }
    ended += 1;
    await tellMeta(call, 'terminate');
  }

  const quiet = { heartbeatAt: { lt: ago(CALL_SILENT_MAX_MS) } };
  const silent = await prisma.whatsAppCall.findMany({
    where: { status: 'answered', ...quiet },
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
    if (!(await callState.hangUp(call, call.heartbeatAt ?? now, quiet))) continue;
    ended += 1;
    await tellMeta(call, 'terminate');
  }
  return { released, missed, ended };
}

const DAY_MS = 24 * 60 * 60 * 1000;

const HAS_FILES = { OR: [{ recordingState: 'stored' }, { transcriptState: 'stored' }] };

/** Removes recordings and transcripts that are older than the days set for their call. */
export async function cleanUpCallFiles(now = new Date()): Promise<{ removed: number }> {
  const rows = await prisma.whatsAppCall.findMany({
    where: HAS_FILES,
    distinct: ['keepDays'],
    select: { keepDays: true },
  });
  let removed = 0;
  for (const keepDays of new Set(rows.map((row) => row.keepDays))) {
    const old = await prisma.whatsAppCall.findMany({
      where: {
        keepDays,
        startedAt: { lt: new Date(now.getTime() - keepDays * DAY_MS) },
        ...HAS_FILES,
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

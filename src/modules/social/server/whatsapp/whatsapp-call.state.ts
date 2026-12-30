import 'server-only';
import type { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import type { WhatsAppCallStatus } from '../../types/whatsapp-calls';
import type { RingTarget } from './whatsapp-call.targets';

/*
 * Every change of a call's status. Meta, several browsers and the clean-up job act on the same call
 * at once, so each step is one update that names the status it starts from: only one of them changes
 * the row, and the others get `false`. A call that is over stays over.
 */

const OVER = { remoteSdp: null };

async function step(
  where: Prisma.WhatsAppCallWhereInput & {
    status: WhatsAppCallStatus | { in: WhatsAppCallStatus[] };
  },
  data: Prisma.WhatsAppCallUncheckedUpdateManyInput & { status: WhatsAppCallStatus }
): Promise<boolean> {
  const { count } = await prisma.whatsAppCall.updateMany({ where, data });
  return count > 0;
}

export function isDuplicate(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === 'P2002';
}

export interface NewCall {
  organizationId: string;
  customerId: string | null;
  conversationId: string;
  phoneNumberId: string;
  metaCallId: string;
  startedAt: Date;
  /** Days that its recording and transcript stay. */
  keepDays: number;
}

/** A call that a team member starts. Meta's id comes later. */
export type NewOutboundCall = Omit<NewCall, 'metaCallId' | 'startedAt'> & { startedById: string };

/** What Meta was asked to keep of a call, and why it was not when it refused. */
export interface AskedCapture {
  recordingAsked: boolean;
  transcriptAsked: boolean;
  error: string | null;
}

export interface CallEnd {
  at: Date;
  /** Meta says how long people talked only when somebody answered. */
  durationSec: number | null;
  error?: string | null;
  /** What it was when nobody answered; `missed` when left out. */
  otherwise?: 'missed' | 'failed';
}

/** What became of the call, or null when it was over already. */
export type CallOutcome = 'ended' | 'missed' | 'failed' | null;

const seconds = (from: Date | null, to: Date) =>
  from ? Math.max(0, Math.round((to.getTime() - from.getTime()) / 1000)) : null;

export const callState = {
  /** A customer calls. Null when we know the call already, also when it is over already. */
  async ring(call: NewCall & { remoteSdp: string }, targets: RingTarget[]): Promise<string | null> {
    try {
      const { id } = await prisma.whatsAppCall.create({
        data: {
          ...call,
          direction: 'inbound',
          status: 'ringing',
          rings: { create: targets },
        },
        select: { id: true },
      });
      return id;
    } catch (error) {
      if (isDuplicate(error)) return null;
      throw error;
    }
  },

  /**
   * The end of a call whose start never reached us, or not yet. The row keeps a start that comes
   * late from ringing. False when the call is there by now.
   */
  async storeOver(call: NewCall, end: CallEnd): Promise<boolean> {
    try {
      await prisma.whatsAppCall.create({
        data: {
          ...call,
          direction: 'inbound',
          status: end.durationSec === null ? 'missed' : 'ended',
          endedAt: end.at,
          durationSec: end.durationSec,
          error: end.error ?? null,
        },
      });
      return true;
    } catch (error) {
      if (isDuplicate(error)) return false;
      throw error;
    }
  },

  /** Someone pressed Answer. */
  claim(id: string, userId: string): Promise<boolean> {
    return step(
      { id, status: 'ringing', answeredById: null },
      { status: 'connecting', answeredById: userId, claimedAt: new Date() }
    );
  },

  /**
   * Still theirs, and Meta is asked to connect it now. From here on the call only rings again when
   * Meta clearly says no: somebody may be on the line already.
   */
  asking(id: string, userId: string): Promise<boolean> {
    return step(
      { id, status: 'connecting', answeredById: userId, acceptSentAt: null },
      { status: 'connecting', acceptSentAt: new Date() }
    );
  },

  /** Meta took their answer. */
  answered(id: string, userId: string, asked: AskedCapture): Promise<boolean> {
    const now = new Date();
    return step(
      { id, status: 'connecting', answeredById: userId },
      { status: 'answered', answeredAt: now, heartbeatAt: now, ...asked }
    );
  },

  /** We call someone. The row is there before Meta knows of it, so no event can miss it. */
  async start(call: NewOutboundCall): Promise<string> {
    const now = new Date();
    const { id } = await prisma.whatsAppCall.create({
      data: { ...call, direction: 'outbound', status: 'ringing', startedAt: now, heartbeatAt: now },
      select: { id: true },
    });
    return id;
  },

  /** Meta's id of a call we make, from its answer or from its first event. */
  async named(id: string, metaCallId: string): Promise<void> {
    await prisma.whatsAppCall.updateMany({ where: { id, metaCallId: null }, data: { metaCallId } });
  },

  /** How Meta connects a call we make. False when it is over, or was known already. */
  async reachable(id: string, remoteSdp: string): Promise<boolean> {
    const { count } = await prisma.whatsAppCall.updateMany({
      where: {
        id,
        direction: 'outbound',
        status: { in: ['ringing', 'answered'] },
        remoteSdp: null,
      },
      data: { remoteSdp },
    });
    return count > 0;
  },

  /** They took our call. */
  picked(id: string, at: Date): Promise<boolean> {
    return step(
      { id, status: 'ringing', direction: 'outbound' },
      { status: 'answered', answeredAt: at }
    );
  },

  /** Our call is over before they took it: they did not want it, we hung up, or it never started. */
  giveUp(
    id: string,
    status: 'declined' | 'missed' | 'failed',
    error: string | null = null,
    onlyIf: Prisma.WhatsAppCallWhereInput = {}
  ): Promise<boolean> {
    return step(
      { ...onlyIf, id, status: 'ringing', direction: 'outbound' },
      { status, endedAt: new Date(), ...(error ? { error: error.slice(0, 191) } : {}), ...OVER }
    );
  },

  /** They could not take it after all, so it rings again. */
  release(id: string, userId: string): Promise<boolean> {
    return step(
      { id, status: 'connecting', answeredById: userId, acceptSentAt: null },
      { status: 'ringing', answeredById: null, claimedAt: null }
    );
  },

  /** Meta said no to connecting it, so it rings again too. */
  refused(id: string, userId: string): Promise<boolean> {
    return step(
      { id, status: 'connecting', answeredById: userId },
      { status: 'ringing', answeredById: null, claimedAt: null, acceptSentAt: null }
    );
  },

  /** The same for everyone who pressed Answer before `before` and never got further. */
  async releaseStale(before: Date): Promise<number> {
    const { count } = await prisma.whatsAppCall.updateMany({
      where: { status: 'connecting', claimedAt: { lt: before }, acceptSentAt: null },
      data: { status: 'ringing', answeredById: null, claimedAt: null },
    });
    return count;
  },

  /** Nobody of the team wants it. */
  decline(id: string): Promise<boolean> {
    return step({ id, status: 'ringing' }, { status: 'declined', endedAt: new Date(), ...OVER });
  },

  /** Meta was asked to connect it and may have, but the browser is not there: nobody can take it. */
  fail(id: string, userId: string, error: string): Promise<boolean> {
    return step(
      { id, status: 'connecting', answeredById: userId, acceptSentAt: { not: null } },
      { status: 'failed', endedAt: new Date(), error: error.slice(0, 191), ...OVER }
    );
  },

  /** The same when nobody is left to say how it went. */
  failStale(id: string, askedBefore: Date): Promise<boolean> {
    return step(
      { id, status: 'connecting', acceptSentAt: { lt: askedBefore } },
      { status: 'failed', endedAt: new Date(), error: 'No clear answer from Meta', ...OVER }
    );
  },

  /** We end it. */
  hangUp(
    call: { id: string; answeredAt: Date | null },
    at = new Date(),
    onlyIf: Prisma.WhatsAppCallWhereInput = {}
  ): Promise<boolean> {
    return step(
      { ...onlyIf, id: call.id, status: 'answered' },
      { status: 'ended', endedAt: at, durationSec: seconds(call.answeredAt, at), ...OVER }
    );
  },

  /** Meta says it is over, or it rang for too long. */
  async finish(call: { id: string; answeredAt: Date | null }, end: CallEnd): Promise<CallOutcome> {
    const over = {
      endedAt: end.at,
      ...(end.error ? { error: end.error.slice(0, 191) } : {}),
      ...OVER,
    };
    const talked = () =>
      step(
        { id: call.id, status: 'answered' },
        {
          status: 'ended',
          durationSec: end.durationSec ?? seconds(call.answeredAt, end.at),
          ...over,
        }
      );
    if (await talked()) return 'ended';
    const status = end.durationSec === null ? (end.otherwise ?? 'missed') : 'ended';
    if (
      await step(
        { id: call.id, status: { in: ['ringing', 'connecting'] } },
        {
          status,
          durationSec: end.durationSec,
          // Whoever pressed Answer did not get to talk.
          ...(end.durationSec === null
            ? { answeredById: null }
            : { answeredAt: new Date(end.at.getTime() - end.durationSec * 1000) }),
          ...over,
        }
      )
    ) {
      return status;
    }
    // It was answered between the two.
    if (await talked()) return 'ended';
    // We hung up first; Meta counts better.
    if (end.durationSec !== null) {
      await prisma.whatsAppCall.updateMany({
        where: { id: call.id, status: 'ended' },
        data: { durationSec: end.durationSec },
      });
    }
    return null;
  },
};

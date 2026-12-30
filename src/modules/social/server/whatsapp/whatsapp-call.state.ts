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
}

export interface CallEnd {
  at: Date;
  /** Meta says how long people talked only when somebody answered. */
  durationSec: number | null;
  error?: string | null;
}

/** What became of the call, or null when it was over already. */
export type CallOutcome = 'ended' | 'missed' | null;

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

  /** Still theirs, and with the full time again for Meta's part. */
  keep(id: string, userId: string): Promise<boolean> {
    return step(
      { id, status: 'connecting', answeredById: userId },
      { status: 'connecting', claimedAt: new Date() }
    );
  },

  /** Meta took their answer. */
  answered(id: string, userId: string): Promise<boolean> {
    const now = new Date();
    return step(
      { id, status: 'connecting', answeredById: userId },
      { status: 'answered', answeredAt: now, heartbeatAt: now }
    );
  },

  /** They could not take it after all, so it rings again. */
  release(id: string, userId: string): Promise<boolean> {
    return step(
      { id, status: 'connecting', answeredById: userId },
      { status: 'ringing', answeredById: null, claimedAt: null }
    );
  },

  /** The same for everyone who pressed Answer before `before` and never got further. */
  async releaseStale(before: Date): Promise<number> {
    const { count } = await prisma.whatsAppCall.updateMany({
      where: { status: 'connecting', claimedAt: { lt: before } },
      data: { status: 'ringing', answeredById: null, claimedAt: null },
    });
    return count;
  },

  /** Nobody of the team wants it. */
  decline(id: string): Promise<boolean> {
    return step({ id, status: 'ringing' }, { status: 'declined', endedAt: new Date(), ...OVER });
  },

  /** The browser could not finish and Meta may have connected it, so nobody else can take it. */
  fail(id: string, userId: string, error: string): Promise<boolean> {
    return step(
      { id, status: 'connecting', answeredById: userId },
      { status: 'failed', endedAt: new Date(), error: error.slice(0, 191), ...OVER }
    );
  },

  /** We end it. */
  hangUp(call: { id: string; answeredAt: Date | null }, at = new Date()): Promise<boolean> {
    return step(
      { id: call.id, status: 'answered' },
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
    const status = end.durationSec === null ? 'missed' : 'ended';
    if (
      await step(
        { id: call.id, status: { in: ['ringing', 'connecting'] } },
        {
          status,
          durationSec: end.durationSec,
          // Whoever pressed Answer did not get to talk.
          ...(status === 'missed' ? { answeredById: null } : {}),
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

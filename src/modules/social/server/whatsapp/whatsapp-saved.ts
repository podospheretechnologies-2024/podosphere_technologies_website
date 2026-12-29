import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import type { SavedInfo } from '../../types/ads';
import { savedOrLoad, type SavedRef } from '../saved-answers/saved-answer';

/*
 * What Meta says about a WhatsApp number, kept in our database: its templates, the number itself,
 * the state of the account and the totals of 30 days. Never a message, a contact or a token.
 */

const HOUR_MS = 60 * 60_000;

/** An older answer is still shown, and read again after the response. */
const MAX_AGE_MS = {
  templates: HOUR_MS,
  number: HOUR_MS,
  health: 6 * HOUR_MS,
  stats_30: HOUR_MS,
};
export type WhatsAppSavedKind = keyof typeof MAX_AGE_MS;

/** A send trusts the saved templates this long. */
export const TEMPLATES_FRESH_MS = MAX_AGE_MS.templates;
/** A list as new as this is not read again when a template is not in it or was refused. */
export const TEMPLATES_JUST_READ_MS = 30_000;

export interface WhatsAppSavedAccount {
  organizationId: string;
  /**
   * The connection the answer was read with, found through the client scope first. For the number of
   * .env, which has no connection, its phone number id: only the operator's workspace gets there.
   */
  savedId: string;
  wabaId: string | undefined;
}

export function whatsAppRef(
  { organizationId, savedId, wabaId }: WhatsAppSavedAccount,
  kind: WhatsAppSavedKind
): SavedRef {
  // A webhook names only the WhatsApp Business account, so that is the key.
  return { organizationId, provider: 'whatsapp', accountId: savedId, kind, key: wabaId ?? '' };
}

/** For a page or a route, see `savedOrLoad`. Never for a send. */
export async function savedForPage<T>(
  account: WhatsAppSavedAccount,
  kind: WhatsAppSavedKind,
  load: () => Promise<T>,
  { fresh = false }: { fresh?: boolean } = {}
): Promise<{ payload: T; saved: SavedInfo }> {
  const { answer, info } = await savedOrLoad<T>(whatsAppRef(account, kind), load, {
    source: 'Meta',
    maxAgeMs: MAX_AGE_MS[kind],
    fresh,
  });
  return { payload: answer.payload, saved: info };
}

/**
 * Meta changed something: the next look at any number of this WhatsApp Business account reads it again,
 * with `readBefore` only what was read before that. A read that runs right now may still hold the
 * old state, so it loses its lock. Only a note: it never throws.
 */
export async function markWhatsAppOld(
  wabaId: string,
  kinds: WhatsAppSavedKind[],
  readBefore?: Date
): Promise<void> {
  try {
    await prisma.socialSavedAnswer.updateMany({
      where: {
        provider: 'whatsapp',
        kind: { in: kinds },
        key: wabaId,
        ...(readBefore ? { readAt: { lt: readBefore } } : {}),
      },
      data: { readAt: null, attemptAt: null, lockedUntil: null },
    });
  } catch (error) {
    console.error(`[whatsapp] could not mark ${kinds.join(', ')} as old`, error);
  }
}

/** One line for two answers on one page: the older time counts. */
export function bothSaved(a: SavedInfo, b: SavedInfo): SavedInfo {
  return {
    readAt: a.readAt && b.readAt ? (a.readAt < b.readAt ? a.readAt : b.readAt) : null,
    refreshing: a.refreshing || b.refreshing,
    notice: a.notice ?? b.notice,
  };
}

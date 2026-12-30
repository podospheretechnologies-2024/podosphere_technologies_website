import 'server-only';
import type { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import type { SavedInfo } from '../../types/ads';
import type { WhatsAppTemplate } from '../../types/whatsapp';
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
/** One short read of Meta: after a restart in the middle of it, others wait only this long. */
export const READ_LOCK_MS = 60_000;
/** With nothing saved yet a page waits this long for the read of somebody else. */
const WAIT_FOR_OTHER_MS = 8_000;

export const TOKEN_DEAD =
  'The WhatsApp token is expired or revoked. Generate a new one for the system user.';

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
    lockMs: READ_LOCK_MS,
    waitMs: WAIT_FOR_OTHER_MS,
  });
  return {
    payload: answer.payload,
    saved: answer.error === TOKEN_DEAD ? { ...info, tokenDead: true } : info,
  };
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

/**
 * We changed a template at Meta ourselves: every saved list of this WhatsApp Business account shows
 * it, because Meta's own list can lag behind. The lists count as old. Never throws.
 */
export async function changeSavedTemplates(
  wabaId: string,
  change: (templates: WhatsAppTemplate[]) => WhatsAppTemplate[]
): Promise<void> {
  await markWhatsAppOld(wabaId, ['templates']);
  try {
    const rows = await prisma.socialSavedAnswer.findMany({
      where: { provider: 'whatsapp', kind: 'templates', key: wabaId },
      select: { id: true, payload: true },
    });
    for (const { id, payload } of rows) {
      if (!Array.isArray(payload)) continue;
      const changed = change(payload as unknown as WhatsAppTemplate[]);
      await prisma.socialSavedAnswer.updateMany({
        where: { id, readAt: null },
        data: { payload: changed as unknown as Prisma.InputJsonValue },
      });
    }
  } catch (error) {
    console.error('[whatsapp] could not put the change into the saved templates', error);
  }
}

/** After a read that nobody asked for with Refresh: the button does not have to wait for it. */
export async function allowRefresh(account: WhatsAppSavedAccount, kind: WhatsAppSavedKind) {
  const { provider, accountId, key } = whatsAppRef(account, kind);
  await prisma.socialSavedAnswer.updateMany({
    where: { provider, accountId, kind, key },
    data: { attemptAt: null },
  });
}

/** One line for two answers on one page: the older time counts. */
export function bothSaved(a: SavedInfo, b: SavedInfo): SavedInfo {
  return {
    readAt: a.readAt && b.readAt ? (a.readAt < b.readAt ? a.readAt : b.readAt) : null,
    refreshing: a.refreshing || b.refreshing,
    notice: a.notice ?? b.notice,
    ...(a.tokenDead || b.tokenDead ? { tokenDead: true } : {}),
  };
}

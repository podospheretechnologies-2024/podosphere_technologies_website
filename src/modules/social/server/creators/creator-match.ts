import type { CreatorMatch } from '../../config/creators';
import { normalizeCode, trackKeyOf, type OrderToMatch } from '../post-sales/post-sales.match';

/**
 * Which creator an order counts for. A second label beside the post: `matchOrder` never hears of it,
 * so the numbers of posts stay as they are. Pure: everything it needs to know is handed in.
 */

export interface CodeOfCreator {
  id: string;
  collabId: string;
  /** Orders before this do not count. */
  startsAt: Date;
}

/** Everything of ONE client. */
export interface CreatorContext {
  /** By uppercase code; a code belongs to one collaboration. */
  codes: ReadonlyMap<string, CodeOfCreator>;
  /** Collaboration by track key. */
  links: ReadonlyMap<string, string>;
}

export interface CreatorCredit {
  creatorCollabId: string;
  creatorMatch: CreatorMatch;
  creatorCodeId: string | null;
}

/** At most one creator per order: code, else last click, else earlier click. */
export function matchCreator(
  order: OrderToMatch,
  { codes, links }: CreatorContext
): CreatorCredit | null {
  const orderedAt = Date.parse(order.createdAt);
  const code = order.discountCodes
    .flatMap((text) => codes.get(normalizeCode(text)) ?? [])
    .filter((row) => row.startsAt.getTime() <= orderedAt)
    .sort((a, b) => b.startsAt.getTime() - a.startsAt.getTime() || a.id.localeCompare(b.id))[0];
  if (code) {
    return { creatorCollabId: code.collabId, creatorMatch: 'code', creatorCodeId: code.id };
  }

  const journey = order.journey?.ready ? order.journey : null;
  for (const [creatorMatch, visit] of [
    // As for posts: with no last visit, the first one is the only one, so it was the last as well.
    ['last_click', journey?.lastVisit ?? journey?.firstVisit],
    ['first_click', journey?.firstVisit],
  ] as const) {
    const creatorCollabId = links.get(trackKeyOf(visit ?? null) ?? '');
    if (creatorCollabId) return { creatorCollabId, creatorMatch, creatorCodeId: null };
  }
  return null;
}

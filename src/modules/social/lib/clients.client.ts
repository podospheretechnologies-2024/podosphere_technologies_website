import { ApiError } from '@/shared/lib/fetcher';
import type { AssetMove } from '../types/client';

const KIND_LABEL: Record<AssetMove['kind'], string> = {
  channel: 'Channel',
  meta_ad: 'Meta ad account',
  google_ad: 'Google Ads account',
};

/** The moves a 409 asks to confirm, or null for every other error. */
export function movesToConfirm(error: unknown): AssetMove[] | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null;
  const moves = (error.body as { moves?: AssetMove[] } | null)?.moves;
  return Array.isArray(moves) && moves.length > 0 ? moves : null;
}

function count(value: number, one: string, many: string): string[] {
  return value > 0 ? [`${value} ${value === 1 ? one : many}`] : [];
}

/** "Channel, now on Francoleone. 12 posts and 3 leads move with it." */
export function describeMove(move: AssetMove): string {
  const from = move.fromClient ? `now on ${move.fromClient}` : 'not on a client yet';
  const follows = move.follows
    ? [
        ...count(move.follows.posts, 'post', 'posts'),
        ...count(move.follows.threads, 'conversation', 'conversations'),
        ...count(move.follows.leads, 'lead', 'leads'),
      ]
    : [];
  return [
    `${KIND_LABEL[move.kind]}, ${from}.`,
    follows.length > 0 ? `Moves with it: ${follows.join(', ')}.` : '',
    move.agency ? "Marked as the agency's own ad account." : '',
  ]
    .filter(Boolean)
    .join(' ');
}

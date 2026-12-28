import 'server-only';
import { createHash } from 'node:crypto';
import { channelOptionsKey, readChannelOptions } from '../../config/channel-options';

export interface VersionRow {
  id: string;
  parentPostId: string | null;
  integrationId: string;
  publishDate: Date;
  content: string;
  firstComment: string | null;
  media: unknown;
  /** `SocialPost.settings` as stored; only the channel options count. */
  settings?: unknown;
}

/**
 * Fingerprint of what a client looks at when they decide on a post: text, media, comments, channels,
 * channel options (only when there are any) and time. It goes to the portal with the post and comes
 * back with the yes, so an open tab cannot approve something else than it shows. Notes and tags do
 * not change it. The order of the rows does not matter.
 */
export function postVersion(rows: readonly VersionRow[]): string {
  const parentOf = new Map(rows.map((row) => [row.id, row.parentPostId]));
  const placeInThread = (row: VersionRow) => {
    let place = 0;
    for (let id = row.parentPostId; id; id = parentOf.get(id) ?? null) place += 1;
    return place;
  };
  const parts = rows.map((row) => {
    const options = channelOptionsKey(readChannelOptions(row.settings));
    return JSON.stringify([
      row.integrationId,
      placeInThread(row),
      row.publishDate.toISOString(),
      row.content,
      row.firstComment ?? null,
      row.media ?? [],
      ...(options ? [options] : []),
    ]);
  });
  return createHash('sha256').update(parts.sort().join('\n')).digest('hex').slice(0, 32);
}

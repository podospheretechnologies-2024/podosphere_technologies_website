import { readChannelOptions } from '../../config/channel-options';
import { threadPublishProblem } from '../../config/publish-rules';
import type { PostMedia } from '../../types/post';

export interface PublishableRow {
  integrationId: string;
  parentPostId: string | null;
  content: string;
  /** `SocialPost.media` as stored (JSON). */
  media: unknown;
  /** `SocialPost.settings` as stored (JSON). */
  settings?: unknown;
  integration: { providerIdentifier: string; name: string };
}

export function storedMedia(value: unknown): PostMedia[] {
  return Array.isArray(value) ? (value as PostMedia[]) : [];
}

/** First reason a channel of this post group would refuse it, or null when it can be published. */
export function groupPublishProblem(
  rows: readonly PublishableRow[],
  mimeTypeById: ReadonlyMap<string, string | null>
): string | null {
  for (const root of rows.filter((row) => !row.parentPostId)) {
    const thread = [
      root,
      ...rows.filter((row) => row.parentPostId && row.integrationId === root.integrationId),
    ];
    const problem = threadPublishProblem(
      root.integration.providerIdentifier,
      thread.map((row) => {
        const options = row === root ? readChannelOptions(row.settings) : undefined;
        const thumbnailId = options?.youtube?.thumbnailMediaId;
        return {
          content: row.content,
          options,
          ...(thumbnailId ? { thumbnail: { mimeType: mimeTypeById.get(thumbnailId) } } : {}),
          media: storedMedia(row.media).map((item) => ({
            type: item.type,
            format: item.format,
            mimeType: mimeTypeById.get(item.id),
          })),
        };
      })
    );
    if (problem) return `${root.integration.name}: ${problem}`;
  }
  return null;
}

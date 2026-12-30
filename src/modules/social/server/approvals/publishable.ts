import { readChannelOptions } from '../../config/channel-options';
import { threadPublishProblem, type PublishRuleMedia } from '../../config/publish-rules';
import { withPostFormat } from '../../lib/post-media';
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
  /** What the library knows about each file, by media id. */
  fileById: ReadonlyMap<string, Omit<PublishRuleMedia, 'type' | 'format'>>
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
          ...(thumbnailId ? { thumbnail: fileById.get(thumbnailId) } : {}),
          media: withPostFormat(storedMedia(row.media)).map((item) => ({
            ...fileById.get(item.id),
            id: item.id,
            alt: item.alt,
            type: item.type,
            format: item.format,
          })),
        };
      })
    );
    if (problem) return `${root.integration.name}: ${problem}`;
  }
  return null;
}

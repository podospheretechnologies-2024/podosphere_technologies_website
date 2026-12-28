import type { ChannelOptions } from '../channel-options';
import type { MediaFormat } from '../media';

export interface PublishRuleMedia {
  type: 'image' | 'video';
  format?: MediaFormat;
  /** Left out when unknown; the file type is then not checked. */
  mimeType?: string | null;
}

export interface PublishRuleItem {
  content: string;
  media: readonly PublishRuleMedia[];
  /** Only on the first item of a thread, and only what belongs to the channel. */
  options?: ChannelOptions;
  /** The file behind `options.youtube.thumbnailMediaId`. */
  thumbnail?: Pick<PublishRuleMedia, 'mimeType'> & { fileSize?: number };
}

/** Why this item cannot be published on the platform, or null when nothing is known to be wrong. */
export type PublishRule = (item: PublishRuleItem) => string | null;

export function countVideos(media: readonly PublishRuleMedia[]): number {
  return media.filter((item) => item.type === 'video').length;
}

import type { ChannelOptions } from '../channel-options';
import type { MediaFormat } from '../media';

export interface PublishRuleMedia {
  type: 'image' | 'video';
  format?: MediaFormat;
  /** To find the file that a tagged person is on. */
  id?: string;
  /** Everything below is left out when unknown; it is then not checked. */
  alt?: string | null;
  mimeType?: string | null;
  /** Pixels. */
  width?: number | null;
  height?: number | null;
  /** Bytes. */
  fileSize?: number;
  /** Known in the browser, and on the server when the file itself was read. */
  durationSeconds?: number;
}

export interface PublishRuleItem {
  content: string;
  media: readonly PublishRuleMedia[];
  /** Only on the first item of a thread, and only what belongs to the channel. */
  options?: ChannelOptions;
  /** The file behind `options.youtube.thumbnailMediaId`. */
  thumbnail?: Pick<PublishRuleMedia, 'mimeType' | 'fileSize'>;
}

/** Why this item cannot be published on the platform, or null when nothing is known to be wrong. */
export type PublishRule = (item: PublishRuleItem) => string | null;

export function countVideos(media: readonly PublishRuleMedia[]): number {
  return media.filter((item) => item.type === 'video').length;
}

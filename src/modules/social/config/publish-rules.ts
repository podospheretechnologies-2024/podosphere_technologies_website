import type { MediaFormat } from './media';

/**
 * What each platform refuses at publish time, so it can be shown while someone is
 * still looking instead of failing the post hours later. Only mirrors limits the
 * providers in server/integrations/providers really enforce.
 */
export interface PublishRuleMedia {
  type: 'image' | 'video';
  format?: MediaFormat;
  /** Left out when unknown; the file type is then not checked. */
  mimeType?: string | null;
}

export interface PublishRuleItem {
  content: string;
  media: readonly PublishRuleMedia[];
}

const INSTAGRAM_MAX_MEDIA = 10;
const FACEBOOK_MAX_IMAGES = 10;
const LINKEDIN_MAX_IMAGES = 20;
const THREADS_MAX_IMAGES = 20;

/** Channels that cannot publish the follow-up items of a thread. */
const NO_FOLLOW_UPS = new Set(['pinterest', 'youtube', 'google-business']);

function hasUnsupportedImage(media: readonly PublishRuleMedia[]): boolean {
  return media.some(
    (item) =>
      item.type === 'image' &&
      Boolean(item.mimeType) &&
      !['image/jpeg', 'image/jpg', 'image/png'].includes(item.mimeType!.toLowerCase())
  );
}

/** Why this item cannot be published on the platform, or null when nothing is known to be wrong. */
export function publishProblem(
  providerIdentifier: string,
  { content, media }: PublishRuleItem
): string | null {
  const videos = media.filter((item) => item.type === 'video').length;
  const hasStory = media.some((item) => item.format === 'story');

  switch (providerIdentifier) {
    case 'instagram':
      if (media.length === 0) return 'Instagram posts need at least one image or video';
      if (media.length > INSTAGRAM_MAX_MEDIA) {
        return `Instagram posts can have up to ${INSTAGRAM_MAX_MEDIA} images or videos`;
      }
      if (hasStory && media.length > 1) return 'An Instagram story can have one image or video';
      if (hasUnsupportedImage(media)) return 'Instagram accepts JPEG or PNG images only';
      return null;

    case 'facebook':
      if (hasStory) {
        return media.length > 1 ? 'A Facebook story can have one image or video' : null;
      }
      if (videos > 0 && media.length > 1) return 'Facebook posts can have one video or only images';
      if (media.length > FACEBOOK_MAX_IMAGES) {
        return `Facebook posts can have up to ${FACEBOOK_MAX_IMAGES} images`;
      }
      return null;

    case 'threads':
      if (videos > 0) return 'Videos cannot be posted to Threads from here yet';
      if (media.some((item) => item.format === 'story' || item.format === 'reel')) {
        return 'Threads does not support stories or reels';
      }
      if (media.length > THREADS_MAX_IMAGES) {
        return `Threads posts can have up to ${THREADS_MAX_IMAGES} images`;
      }
      if (hasUnsupportedImage(media)) return 'Threads accepts JPEG or PNG images only';
      if (media.length === 0 && !content.trim()) return 'Threads posts need text or an image';
      return null;

    case 'linkedin':
      if (videos > 0 && media.length > 1) return 'LinkedIn posts can have one video or only images';
      if (media.length > LINKEDIN_MAX_IMAGES) {
        return `LinkedIn posts can have up to ${LINKEDIN_MAX_IMAGES} images`;
      }
      return null;

    case 'pinterest':
      if (videos > 0) return 'Pinterest video pins are not supported yet';
      return media.length === 0 ? 'Pinterest pins need an image' : null;

    case 'youtube':
      return videos === 0 ? 'YouTube posts need a video' : null;

    default:
      return null;
  }
}

/** Same check for a whole thread. Media on a comment is only sent on Threads. */
export function threadPublishProblem(
  providerIdentifier: string,
  items: readonly PublishRuleItem[]
): string | null {
  if (items.length > 1 && NO_FOLLOW_UPS.has(providerIdentifier)) {
    return 'Follow-up comments cannot be published on this channel';
  }
  const checked = providerIdentifier === 'threads' ? items : items.slice(0, 1);
  for (const item of checked) {
    const problem = publishProblem(providerIdentifier, item);
    if (problem) return problem;
  }
  return null;
}

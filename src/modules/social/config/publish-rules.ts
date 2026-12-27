import type { MediaFormat } from './media';

/**
 * What each platform refuses at publish time, so it can be shown while someone is
 * still looking instead of failing the post hours later. Only what would certainly fail: limits
 * the providers in server/integrations/providers enforce, or that Meta documents as a maximum.
 * Everything else is a note (`publishNotes`). The composer and the server use the same functions.
 */
export interface PublishRuleMedia {
  type: 'image' | 'video';
  format?: MediaFormat;
  /** Everything below is left out when unknown; it is then not checked. */
  mimeType?: string | null;
  /** Pixels. */
  width?: number | null;
  height?: number | null;
  /** Bytes. */
  fileSize?: number;
  /** Only the browser knows it. */
  durationSeconds?: number;
}

export interface PublishRuleItem {
  content: string;
  media: readonly PublishRuleMedia[];
}

const INSTAGRAM_MAX_MEDIA = 10;
const MB = 1024 * 1024;
/** Limits from Meta's "IG User Media" page. */
const INSTAGRAM_MAX_JPEG_SIZE = 8 * MB;
const INSTAGRAM_MAX_VIDEO_SIZE = 300 * MB;
const INSTAGRAM_MAX_STORY_VIDEO_SIZE = 100 * MB;
const INSTAGRAM_MIN_VIDEO_SECONDS = 3;
const INSTAGRAM_MAX_REEL_SECONDS = 15 * 60;
const INSTAGRAM_MAX_STORY_SECONDS = 60;
/** Feed pictures: from 4:5 (tall) to 1.91:1 (wide), with room for a picture that is a pixel off. */
const INSTAGRAM_MIN_RATIO = 4 / 5 - 0.005;
const INSTAGRAM_MAX_RATIO = 1.91 + 0.01;
/** Slides that look the same shape are not worth a note. */
const SAME_SHAPE = 0.02;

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

function ratioOf({ width, height }: PublishRuleMedia): number | null {
  return width && height ? width / height : null;
}

function outsideInstagramFeed(item: PublishRuleMedia): boolean {
  const ratio = item.type === 'image' ? ratioOf(item) : null;
  return ratio !== null && (ratio < INSTAGRAM_MIN_RATIO || ratio > INSTAGRAM_MAX_RATIO);
}

function megabytes(bytes: number): string {
  return `${Math.ceil(bytes / MB)} MB`;
}

/** What Instagram refuses about one file. `slide` is its number when there are several. */
function instagramFileProblem(item: PublishRuleMedia, slide: number | null): string | null {
  const name =
    slide === null ? `This ${item.type === 'video' ? 'video' : 'picture'}` : `Slide ${slide}`;
  const isStory = item.format === 'story';
  const size = item.fileSize ?? 0;

  if (item.type === 'image') {
    // A PNG is turned into a smaller JPG first, so its own size says nothing.
    const isJpeg = /^image\/jpe?g$/i.test(item.mimeType ?? '');
    if (isJpeg && size > INSTAGRAM_MAX_JPEG_SIZE) {
      return `${name} is ${megabytes(size)}. Instagram takes pictures up to 8 MB, so save a smaller one`;
    }
    if (slide === null && !isStory && outsideInstagramFeed(item)) {
      return `${name} is ${item.width} x ${item.height}. Instagram feed pictures must be between 4:5 (tall) and 1.91:1 (wide). Crop it, for example to 1080 x 1350, or publish it as a story`;
    }
    return null;
  }

  // Meta names no limits of its own for a video in a carousel; those are notes instead.
  if (slide !== null) return null;
  const maxSize = isStory ? INSTAGRAM_MAX_STORY_VIDEO_SIZE : INSTAGRAM_MAX_VIDEO_SIZE;
  if (size > maxSize) {
    return `${name} is ${megabytes(size)}. Instagram takes ${isStory ? 'story videos' : 'reels'} up to ${megabytes(maxSize)}, so export a smaller one`;
  }
  const seconds = item.durationSeconds;
  if (seconds !== undefined && seconds < INSTAGRAM_MIN_VIDEO_SECONDS) {
    return `${name} is too short. Instagram needs at least ${INSTAGRAM_MIN_VIDEO_SECONDS} seconds`;
  }
  // The length in the file can be a fraction over what the editor shows.
  if (isStory && seconds !== undefined && seconds >= INSTAGRAM_MAX_STORY_SECONDS + 1) {
    return `${name} is too long. An Instagram story video can be 60 seconds`;
  }
  if (!isStory && seconds !== undefined && seconds >= INSTAGRAM_MAX_REEL_SECONDS + 1) {
    return `${name} is too long. An Instagram reel can be 15 minutes`;
  }
  return null;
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
      for (const [index, item] of media.entries()) {
        const problem = instagramFileProblem(item, media.length > 1 ? index + 1 : null);
        if (problem) return problem;
      }
      return null;

    case 'facebook':
      if (hasStory) {
        return media.length > 1 ? 'A Facebook story can have one image or video' : null;
      }
      if (videos > 0 && media.length > 1) {
        return 'Facebook posts can have one video or only images. Make a separate post for Facebook, or leave out the video';
      }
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

/**
 * Things a person should know before the post goes to the client or out, but that do not stop it:
 * it will look different, or the platform may refuse it.
 */
export function publishNotes(
  providerIdentifier: string,
  { content, media }: PublishRuleItem
): string[] {
  const isMeta = providerIdentifier === 'instagram' || providerIdentifier === 'facebook';
  if (isMeta && media.length === 1 && media[0].format === 'story' && content.trim()) {
    return ['A story goes out without the text. Put what people must read in the picture or video'];
  }
  if (providerIdentifier !== 'instagram' || media.length < 2) return [];

  const notes: string[] = [];
  const outside = media.flatMap((item, index) => (outsideInstagramFeed(item) ? [index + 1] : []));
  const ratios = media.flatMap((item) => ratioOf(item) ?? []);
  if (outside.length > 0) {
    notes.push(
      `Slide ${outside.join(', ')}: Instagram feed pictures should be between 4:5 (tall) and 1.91:1 (wide). Others may be cropped or refused`
    );
  } else if (ratios.some((ratio) => Math.abs(ratio - ratios[0]) > SAME_SHAPE)) {
    notes.push(
      'The slides do not all have the same shape. Instagram crops them to the shape of the first slide'
    );
  }
  for (const [index, item] of media.entries()) {
    if (item.type !== 'video') continue;
    const tooLong = (item.durationSeconds ?? 0) >= INSTAGRAM_MAX_STORY_SECONDS + 1;
    if (tooLong || (item.fileSize ?? 0) > INSTAGRAM_MAX_VIDEO_SIZE) {
      notes.push(
        `Slide ${index + 1}: Instagram may refuse a video in a carousel that is longer than 60 seconds or bigger than 300 MB`
      );
    }
  }
  return notes;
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

/** Notes for a whole thread; only the first post of it carries files on Instagram and Facebook. */
export function threadPublishNotes(
  providerIdentifier: string,
  items: readonly PublishRuleItem[]
): string[] {
  return items[0] ? publishNotes(providerIdentifier, items[0]) : [];
}

import {
  YOUTUBE_TAGS_MAX_LENGTH,
  YOUTUBE_TITLE_MAX_LENGTH,
  youtubeTagsLength,
} from '../channel-options';
import { countVideos, type PublishRule } from './types';

const THUMBNAIL_MAX_SIZE = 50 * 1024 * 1024;
/** `application/octet-stream` is a file whose type we never saved; YouTube looks for itself. */
const THUMBNAIL_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'application/octet-stream'];

export function isYouTubeThumbnailType(mimeType: string): boolean {
  return THUMBNAIL_TYPES.includes(mimeType.toLowerCase());
}

/**
 * Pictures next to the video are fine: one post can go to Instagram and YouTube, and YouTube only
 * gets the video. A < or > in the caption is no problem either, it is replaced when it is sent.
 */
export const youtubeProblem: PublishRule = ({ media, options, thumbnail }) => {
  const videos = countVideos(media);
  if (videos === 0) return 'YouTube posts need a video';
  if (videos > 1) return 'YouTube posts can have only one video';

  const { title = '', tags = [] } = options?.youtube ?? {};
  if (title.length > YOUTUBE_TITLE_MAX_LENGTH) {
    return `The YouTube title can be at most ${YOUTUBE_TITLE_MAX_LENGTH} characters`;
  }
  if (/[<>]/.test(title)) return 'The YouTube title cannot have < or > in it';
  if (tags.some((tag) => /[<>]/.test(tag))) return 'YouTube tags cannot have < or > in them';
  if (youtubeTagsLength(tags) > YOUTUBE_TAGS_MAX_LENGTH) {
    return `YouTube tags can be at most ${YOUTUBE_TAGS_MAX_LENGTH} characters together`;
  }

  if (thumbnail?.mimeType && !isYouTubeThumbnailType(thumbnail.mimeType)) {
    return 'The YouTube thumbnail must be a JPG or PNG picture';
  }
  if ((thumbnail?.fileSize ?? 0) > THUMBNAIL_MAX_SIZE) {
    return 'The YouTube thumbnail can be at most 50 MB';
  }
  return null;
};

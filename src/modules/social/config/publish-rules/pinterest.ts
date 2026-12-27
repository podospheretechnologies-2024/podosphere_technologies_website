import { pinterestOptionsSchema } from '../channel-options';
import { countVideos, type PublishRule } from './types';

export const PINTEREST_MAX_IMAGES = 5;

/** One image, 2 to 5 images as a carousel, or one video with an optional image as its cover. */
export const pinterestProblem: PublishRule = ({ media, options }) => {
  const videos = countVideos(media);
  const images = media.length - videos;

  if (media.length === 0) return 'Pinterest pins need an image or a video';
  if (videos > 1) return 'Pinterest pins can have one video';
  if (videos === 1 && images > 1) {
    return 'A Pinterest video can have one image next to it, which becomes its cover';
  }
  if (images > PINTEREST_MAX_IMAGES) {
    return `Pinterest pins can have up to ${PINTEREST_MAX_IMAGES} images`;
  }

  const checked = pinterestOptionsSchema.safeParse(options?.pinterest ?? {});
  return checked.success ? null : checked.error.issues[0].message;
};

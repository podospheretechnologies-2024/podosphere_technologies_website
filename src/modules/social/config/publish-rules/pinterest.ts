import { pinterestOptionsSchema } from '../channel-options';
import { countVideos, type PublishRule } from './types';

export const PINTEREST_MAX_IMAGES = 5;

/**
 * One image, 2 to 5 images as a carousel, or one video with the first image as its cover. A longer
 * carousel, made for Instagram for example, still goes out with its first images.
 */
export const pinterestProblem: PublishRule = ({ media, options }) => {
  const videos = countVideos(media);

  if (media.length === 0) return 'Pinterest pins need an image or a video';
  if (videos > 1) return 'Pinterest pins can have one video';

  const checked = pinterestOptionsSchema.safeParse(options?.pinterest ?? {});
  return checked.success ? null : checked.error.issues[0].message;
};

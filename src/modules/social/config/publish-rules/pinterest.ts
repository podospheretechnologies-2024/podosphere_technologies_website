import { pinterestOptionsSchema } from '../channel-options';
import { countVideos, type PublishRule } from './types';

/**
 * One image, several images, or one video with the first image as its cover. Of several images, made
 * for Instagram for example, the first one goes out, or the first few when a carousel is asked for.
 */
export const pinterestProblem: PublishRule = ({ media, options }) => {
  const videos = countVideos(media);

  if (media.length === 0) return 'Pinterest pins need an image or a video';
  if (videos > 1) return 'Pinterest pins can have one video';

  const checked = pinterestOptionsSchema.safeParse(options?.pinterest ?? {});
  return checked.success ? null : checked.error.issues[0].message;
};

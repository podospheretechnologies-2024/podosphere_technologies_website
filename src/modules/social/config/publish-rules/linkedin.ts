import { countVideos, type PublishRule } from './types';

const MAX_IMAGES = 20;

/** For the personal profile and the company page. */
export const linkedinProblem: PublishRule = ({ media }) => {
  if (countVideos(media) > 0 && media.length > 1) {
    return 'LinkedIn posts can have one video or only images';
  }
  if (media.length > MAX_IMAGES) return `LinkedIn posts can have up to ${MAX_IMAGES} images`;
  return null;
};

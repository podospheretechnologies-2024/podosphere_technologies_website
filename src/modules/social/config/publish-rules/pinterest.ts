import { countVideos, type PublishRule } from './types';

export const pinterestProblem: PublishRule = ({ media }) => {
  if (countVideos(media) > 0) return 'Pinterest video pins are not supported yet';
  return media.length === 0 ? 'Pinterest pins need an image' : null;
};

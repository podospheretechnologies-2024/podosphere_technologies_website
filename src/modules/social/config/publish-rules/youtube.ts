import { countVideos, type PublishRule } from './types';

export const youtubeProblem: PublishRule = ({ media }) =>
  countVideos(media) === 0 ? 'YouTube posts need a video' : null;

import type { PublishRule } from './types';

/** Instagram takes a sound of its catalogue only for a reel. Every video that is no story is one. */
export const instagramSoundProblem: PublishRule = ({ media, options }) => {
  if (!options?.instagram?.audioId) return null;
  const [video] = media;
  return media.length === 1 && video.type === 'video' && video.format !== 'story'
    ? null
    : 'An Instagram sound needs one video as a reel. Remove the sound, or attach one video that is not a story';
};

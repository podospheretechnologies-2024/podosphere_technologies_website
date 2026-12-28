import { describe, expect, it } from 'vitest';
import { threadPublishProblem, type PublishRuleMedia } from '../publish-rules';

const video: PublishRuleMedia = { type: 'video', format: 'reel' };
const image: PublishRuleMedia = { type: 'image', format: 'post' };
const sound = { instagram: { audioId: '1' } };
const problem = (media: PublishRuleMedia[], options?: object) =>
  threadPublishProblem('instagram', [
    { content: '', media, options },
    { content: 'Comment', media: [] },
  ]);

describe('an Instagram sound', () => {
  it('goes with one video, whatever the upload was called', () => {
    expect(problem([video], sound)).toBeNull();
    expect(problem([{ type: 'video', format: 'post' }], sound)).toBeNull();
    expect(problem([{ type: 'video' }], sound)).toBeNull();
  });

  it.each([
    ['a picture', [image]],
    ['two videos', [video, video]],
    ['a video and a picture', [video, image]],
    ['a story', [{ ...video, format: 'story' as const }]],
  ])('is refused for %s, which goes out without one', (_what, media) => {
    expect(problem(media, sound)).toMatch(/needs one video as a reel. Remove the sound/);
    expect(problem(media)).toBeNull();
    expect(problem(media, { instagram: { audioVolume: 20 } })).toBeNull();
  });
});

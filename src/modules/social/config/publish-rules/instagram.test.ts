import { describe, expect, it } from 'vitest';
import { publishProblem, threadPublishProblem, type PublishRuleMedia } from '../publish-rules';
import { instagramHas, instagramOptionProblems, type InstagramOption } from './instagram';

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

describe('which option goes with which files', () => {
  const picture = { ...image, id: 'p' };
  const film = { ...video, id: 'v' };
  const all: InstagramOption[] = ['collaborators', 'tags', 'location', 'trial', 'sound'];
  it.each<[string, PublishRuleMedia[], InstagramOption[]]>([
    ['nothing', [], []],
    ['a picture', [picture], ['collaborators', 'tags', 'location']],
    ['a reel', [film], all],
    ['a video from the library', [{ ...film, format: 'post' }], all],
    ['a carousel', [picture, film], ['collaborators', 'tags', 'location']],
    ['a carousel of videos', [film, film], ['collaborators', 'location']],
    [
      'a carousel of old stories',
      [{ ...picture, format: 'story' }, picture],
      ['collaborators', 'tags', 'location'],
    ],
    ['a story picture', [{ ...picture, format: 'story' }], ['tags']],
    ['a story video', [{ ...film, format: 'story' }], ['tags']],
  ])('%s', (_what, media, expected) => {
    expect(all.filter((option) => instagramHas(option, media))).toEqual(expected);
  });
});

describe('options that Instagram would refuse', () => {
  const picture = { ...image, id: 'p' };
  const film = { ...video, id: 'v' };
  const tag = (mediaId: string, place: object = { x: 0.5, y: 0.5 }) => ({
    mediaId,
    username: 'asha',
    ...place,
  });
  const check = (media: PublishRuleMedia[], instagram: object) =>
    publishProblem('instagram', { content: '', media, options: { instagram } });

  it.each<[string, PublishRuleMedia[], object, RegExp | null]>([
    ['collaborators on a carousel', [picture, film], { collaborators: ['a'] }, null],
    [
      'collaborators on a story',
      [{ ...picture, format: 'story' }],
      { collaborators: ['a'] },
      /story cannot have collaborators/,
    ],
    ['a location on a reel', [film], { locationId: '1' }, null],
    [
      'a location on a story',
      [{ ...film, format: 'story' }],
      { locationId: '1' },
      /story cannot have a location/,
    ],
    ['a tag on a picture', [picture], { userTags: [tag('p')] }, null],
    [
      'a tag without a place on a picture',
      [picture],
      { userTags: [tag('p', {})] },
      /Show where on the picture/,
    ],
    [
      'a tag without a place on a slide',
      [film, picture],
      { userTags: [tag('p', {})] },
      /on slide 2/,
    ],
    ['a tag without a place on a reel', [film], { userTags: [tag('v', {})] }, null],
    [
      'a tag without a place on a story',
      [{ ...picture, format: 'story' }],
      { userTags: [tag('p', {})] },
      null,
    ],
    [
      'a tag on a video in a carousel',
      [picture, film],
      { userTags: [tag('v', {})] },
      /no tags on a video in a carousel.*slide 2/,
    ],
    [
      'a tag on a file that is gone',
      [picture],
      { userTags: [tag('old')] },
      /no longer in the post/,
    ],
    ['a trial reel', [film], { trial: 'MANUAL' }, null],
    ['a trial of a picture', [picture], { trial: 'MANUAL' }, /exactly one video/],
    [
      'a trial of two videos',
      [film, { ...film, id: 'w' }],
      { trial: 'MANUAL' },
      /exactly one video/,
    ],
    [
      'a trial with collaborators',
      [film],
      { trial: 'MANUAL', collaborators: ['a'] },
      /cannot have collaborators/,
    ],
  ])('%s', (_what, media, instagram, expected) => {
    const found = check(media, instagram);
    if (expected) expect(found).toMatch(expected);
    else expect(found).toBeNull();
  });

  it('counts the alt text of pictures only', () => {
    const long = 'x'.repeat(1001);
    expect(check([{ ...picture, alt: 'x'.repeat(1000) }], {})).toBeNull();
    expect(check([picture, { ...picture, alt: long }], {})).toMatch(
      /alt text on slide 2 is too long/
    );
    expect(check([{ ...film, alt: long }], {})).toBeNull();
    expect(check([{ ...picture, format: 'story', alt: long }], {})).toBeNull();
  });

  it('is said next to each option', () => {
    const story = [{ ...picture, format: 'story' as const }];
    const instagram = { collaborators: ['a'], locationId: '1' };
    expect(
      Object.keys(instagramOptionProblems({ content: '', media: story, options: { instagram } }))
    ).toEqual(['collaborators', 'location']);
  });
});

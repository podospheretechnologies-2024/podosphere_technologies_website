import { describe, expect, it } from 'vitest';
import {
  publishNotes,
  publishProblem,
  threadPublishNotes,
  threadPublishProblem,
  type PublishRuleMedia,
} from './publish-rules';

const image: PublishRuleMedia = { type: 'image', format: 'post', mimeType: 'image/jpeg' };
const video: PublishRuleMedia = { type: 'video', format: 'post', mimeType: 'video/mp4' };
const text = { content: 'Hello', media: [] };

describe('publishProblem', () => {
  it('lets text go out where text is enough', () => {
    for (const provider of ['facebook', 'linkedin', 'threads', 'google-business', 'unknown']) {
      expect(publishProblem(provider, text)).toBeNull();
    }
  });

  it('asks for media where a post cannot exist without it', () => {
    expect(publishProblem('instagram', text)).toMatch(/at least one image/);
    expect(publishProblem('pinterest', text)).toMatch(/need an image/);
    expect(publishProblem('youtube', { content: 'x', media: [image] })).toMatch(/need a video/);
  });

  it('checks the file type only when it is known', () => {
    const webp = { ...image, mimeType: 'image/webp' };
    expect(publishProblem('instagram', { content: '', media: [webp] })).toMatch(/JPEG or PNG/);
    expect(publishProblem('instagram', { content: '', media: [{ type: 'image' }] })).toBeNull();
    expect(publishProblem('facebook', { content: '', media: [webp] })).toBeNull();
  });

  it('rejects mixes the platforms refuse', () => {
    expect(publishProblem('facebook', { content: '', media: [video, image] })).toMatch(/one video/);
    expect(publishProblem('linkedin', { content: '', media: [video, video] })).toMatch(/one video/);
    expect(publishProblem('threads', { content: '', media: [video] })).toMatch(/Threads/);
    expect(publishProblem('instagram', { content: '', media: [video, image] })).toBeNull();
    const story: PublishRuleMedia = { ...image, format: 'story' };
    expect(publishProblem('instagram', { content: '', media: [story, image] })).toMatch(/story/);
  });
});

describe('Instagram file limits', () => {
  const MB = 1024 * 1024;
  const instagram = (...media: PublishRuleMedia[]) =>
    publishProblem('instagram', { content: '', media });
  const sized = (width: number, height: number): PublishRuleMedia => ({ ...image, width, height });

  it.each([
    [1080, 1350, true],
    [1080, 1351, true],
    [1080, 1080, true],
    [1200, 628, true],
    [1080, 1440, false],
    [1080, 1920, false],
    [2400, 1000, false],
  ])('takes a feed picture of %i x %i: %s', (width, height, fits) => {
    const problem = instagram(sized(width, height));
    if (fits) expect(problem).toBeNull();
    else expect(problem).toMatch(`${width} x ${height}`);
    // A story has no such limit, and Facebook neither.
    expect(instagram({ ...sized(width, height), format: 'story' })).toBeNull();
    expect(publishProblem('facebook', { content: '', media: [sized(width, height)] })).toBeNull();
  });

  it('checks the size of pictures and videos', () => {
    expect(instagram({ ...image, fileSize: 9 * MB })).toMatch(/9 MB.*up to 8 MB/);
    expect(instagram({ ...image, mimeType: 'image/png', fileSize: 9 * MB })).toBeNull();
    expect(instagram(image, { ...image, fileSize: 9 * MB })).toMatch(/^Slide 2 is 9 MB/);
    expect(instagram({ ...video, fileSize: 200 * MB })).toBeNull();
    expect(instagram({ ...video, fileSize: 301 * MB })).toMatch(/up to 300 MB/);
    expect(instagram({ ...video, format: 'story', fileSize: 101 * MB })).toMatch(/up to 100 MB/);
  });

  it('checks the length of a video when it is known', () => {
    const long = (durationSeconds: number, format: 'reel' | 'story' = 'reel') =>
      instagram({ ...video, format, durationSeconds });
    expect(long(2)).toMatch(/too short/);
    expect(long(60.4, 'story')).toBeNull();
    expect(long(75, 'story')).toMatch(/60 seconds/);
    expect(long(75)).toBeNull();
    expect(long(16 * 60)).toMatch(/15 minutes/);
  });
});

describe('publishNotes', () => {
  const sized = (width: number, height: number): PublishRuleMedia => ({ ...image, width, height });
  const notes = (provider: string, media: PublishRuleMedia[], content = '') =>
    publishNotes(provider, { content, media });

  it('says that a story loses its text', () => {
    const story: PublishRuleMedia = { ...image, format: 'story' };
    expect(notes('instagram', [story], 'Sale')[0]).toMatch(/without the text/);
    expect(notes('facebook', [story], 'Sale')).toHaveLength(1);
    expect(notes('instagram', [story])).toEqual([]);
    expect(notes('linkedin', [story], 'Sale')).toEqual([]);
  });

  it('warns about slides Instagram crops or may refuse, without stopping them', () => {
    const square = sized(1080, 1080);
    expect(notes('instagram', [square, square])).toEqual([]);
    expect(notes('instagram', [square, sized(1080, 1350)])[0]).toMatch(/same shape/);
    expect(notes('instagram', [square, sized(1080, 1920)])[0]).toMatch(/^Slide 2:/);
    expect(
      publishProblem('instagram', { content: '', media: [square, sized(1080, 1920)] })
    ).toBeNull();
    expect(notes('instagram', [square, { ...video, durationSeconds: 90 }])[0]).toMatch(
      /longer than 60 seconds/
    );
    expect(threadPublishNotes('instagram', [])).toEqual([]);
  });
});

describe('threadPublishProblem', () => {
  it('only checks the first item where comments are text only', () => {
    expect(threadPublishProblem('instagram', [{ content: '', media: [image] }, text])).toBeNull();
  });

  it('refuses follow-ups on channels that cannot comment', () => {
    expect(threadPublishProblem('pinterest', [{ content: '', media: [image] }, text])).toMatch(
      /Follow-up/
    );
  });
});

describe('a LinkedIn page', () => {
  it('has the rules of LinkedIn', () => {
    const videos = { content: '', media: [video, video] };
    expect(publishProblem('linkedin-page', videos)).toBe(publishProblem('linkedin', videos));
    expect(publishProblem('linkedin-page', text)).toBeNull();
    expect(threadPublishProblem('linkedin-page', [text, text])).toBeNull();
  });
});

describe('YouTube, Pinterest and LinkedIn', () => {
  it('are not held to the sizes, shapes and formats of Instagram', () => {
    const long: PublishRuleMedia = {
      ...video,
      format: 'reel',
      width: 1920,
      height: 1080,
      fileSize: 900 * 1024 * 1024,
      durationSeconds: 40 * 60,
    };
    const tall: PublishRuleMedia = {
      ...image,
      format: 'story',
      width: 1000,
      height: 3000,
      fileSize: 9 * 1024 * 1024,
    };
    const allowed: [string, PublishRuleMedia[]][] = [
      ['youtube', [long]],
      ['youtube', [tall, long]],
      ['pinterest', [tall]],
      ['pinterest', [tall, long]],
      ['pinterest', Array<PublishRuleMedia>(12).fill(tall)],
      ['linkedin', [long]],
      ['linkedin-page', Array<PublishRuleMedia>(20).fill(tall)],
    ];
    for (const [provider, media] of allowed) {
      expect(publishProblem(provider, { content: 'Hello', media })).toBeNull();
      expect(publishNotes(provider, { content: 'Hello', media })).toEqual([]);
    }
  });
});

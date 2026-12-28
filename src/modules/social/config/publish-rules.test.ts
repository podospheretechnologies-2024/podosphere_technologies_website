import { describe, expect, it } from 'vitest';
import { publishProblem, threadPublishProblem, type PublishRuleMedia } from './publish-rules';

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

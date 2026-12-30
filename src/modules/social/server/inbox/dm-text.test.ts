import { describe, expect, it } from 'vitest';
import { dmText, isOurText, UNSENT_TEXT } from './dm-text';

describe('isOurText', () => {
  it('knows every line that the inbox writes itself', () => {
    const attachments = ['image', 'sticker', 'ig_story', 'something new'].map((type) => ({
      type,
      payload: { url: 'https://example.com/a.jpg?b=1' },
    }));
    for (const body of [
      UNSENT_TEXT,
      dmText({ is_unsupported: true })!.body,
      dmText({ attachments })!.body,
      dmText({ attachments })!.preview.split(' [')[0],
      '[Button] Get started',
    ]) {
      expect(isOurText(body)).toBe(true);
    }
  });

  it('leaves the words of a person alone, also in brackets', () => {
    for (const body of [
      'Lovely work',
      '[Update] Still lovely',
      '[Image] is lovely',
      '[Image]\nLovely, is it not?',
      `They wrote ${UNSENT_TEXT}`,
      '',
    ]) {
      expect(isOurText(body)).toBe(false);
    }
  });
});

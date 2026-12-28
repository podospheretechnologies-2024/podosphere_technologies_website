import { describe, expect, it } from 'vitest';
import {
  hasAllTags,
  hashtagsToComment,
  hasKeyword,
  putCaption,
  putHashtags,
  putLine,
  putOpening,
  splitHashtags,
} from './post-helper';

const POST = 'Old line\n\nThe rest.\n\n#One #Two';

describe('putting a suggestion into a post', () => {
  it('changes only the part it is about', () => {
    expect(putOpening(POST, 'New line')).toBe('New line\n\nThe rest.\n\n#One #Two');
    expect(putCaption(POST, 'New text')).toBe('New text\n\n#One #Two');
    expect(putLine(POST, 'One more.')).toBe('Old line\n\nThe rest.\n\nOne more.\n\n#One #Two');
    expect(putHashtags(POST, ['#Three'])).toBe('Old line\n\nThe rest.\n\n#Three');
    expect(putHashtags(POST, [])).toBe('Old line\n\nThe rest.');
  });

  it('works on an empty post and one without hashtags', () => {
    expect(putHashtags('', ['#a1'])).toBe('#a1');
    expect(putOpening('', 'Hi')).toBe('Hi');
    expect(putOpening('One line only #a1 #b2', 'Hi')).toBe('Hi\n\nOne line only\n\n#a1 #b2');
  });

  it('keeps the words of a first comment', () => {
    expect(hashtagsToComment('Which one?', ['#a1'])).toBe('Which one?\n\n#a1');
    expect(hashtagsToComment('#old', ['#a1'])).toBe('#a1');
  });
});

it('leaves a hashtag inside a sentence where it is', () => {
  expect(splitHashtags('We love #Jaipur a lot').tags).toBe('');
  expect(splitHashtags('Happy Diwali from #Podosphere').tags).toBe('');
  expect(splitHashtags('Text #one #two 🎉')).toEqual({ text: 'Text', tags: '#one #two 🎉' });
  expect(splitHashtags('जयपुर\n#जयपुर #Diwali')).toEqual({ text: 'जयपुर', tags: '#जयपुर #Diwali' });
});

it('finds keywords and tags in any case', () => {
  expect(hasKeyword('Our Meta  Ads list', 'meta ads')).toBe(true);
  expect(hasKeyword('#MetaAds', 'meta ads')).toBe(true);
  expect(hasKeyword('Shopify', 'meta ads')).toBe(false);
  expect(hasAllTags('#one #TWO', ['#One', '#Two'])).toBe(true);
  expect(hasAllTags('#one', [])).toBe(false);
});

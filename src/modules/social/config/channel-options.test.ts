import { describe, expect, it } from 'vitest';
import {
  channelOptionsSchema,
  cleanChannelOptions,
  describeChannelOptions,
  optionsForProvider,
  readChannelOptions,
  youtubeTagsLength,
} from './channel-options';
import { hasHold } from './hold';

describe('cleanChannelOptions', () => {
  it('is undefined when nothing is set', () => {
    for (const options of [
      undefined,
      null,
      {},
      { youtube: {} },
      { youtube: { title: '  ', tags: [' '], synthetic: false } },
      { linkedin: { asDocument: false } },
      { pinterest: { boardName: 'Lamps' } },
    ]) {
      expect(cleanChannelOptions(options)).toBeUndefined();
    }
  });

  it('keeps what is set, also a "no" that means something', () => {
    expect(
      cleanChannelOptions({
        youtube: { title: ' T ', tags: ['a', ' a', 'b'], madeForKids: false },
        linkedin: {},
      })
    ).toEqual({ youtube: { title: 'T', tags: ['a', 'b'], madeForKids: false } });
  });

  it('keeps only the options of the channel', () => {
    const options = { youtube: { title: 'T' }, linkedin: { asDocument: true } };
    expect(optionsForProvider(options, 'youtube')).toEqual({ youtube: { title: 'T' } });
    expect(optionsForProvider(options, 'linkedin-page')).toEqual({
      linkedin: { asDocument: true },
    });
    expect(optionsForProvider(options, 'instagram')).toBeUndefined();
  });
});

describe('channelOptionsSchema', () => {
  const problem = (input: unknown) =>
    channelOptionsSchema.safeParse(input).error?.issues[0]?.message;

  it('counts empty fields as not filled in and drops unknown ones', () => {
    expect(
      channelOptionsSchema.parse({ pinterest: { link: '', title: 'T', x: 1 }, tiktok: {} })
    ).toEqual({ pinterest: { title: 'T' } });
  });

  it.each([
    [{ youtube: { title: 'x'.repeat(101) } }, /at most 100/],
    [{ youtube: { title: 'a < b' } }, /< or >/],
    [{ youtube: { tags: ['x'.repeat(300), 'y'.repeat(200)] } }, /at most 500/],
    [{ youtube: { privacy: 'friends' } }, /./],
    [{ pinterest: { link: 'javascript:alert(1)' } }, /http/],
    [{ pinterest: { link: `https://a.in/${'x'.repeat(2048)}` } }, /too long/],
    [{ pinterest: { altText: 'x'.repeat(501) } }, /at most 500/],
    [{ pinterest: { boardId: { $ne: 1 } } }, /./],
    ['text', /./],
  ])('refuses %#', (input, message) => {
    expect(problem(input)).toMatch(message);
  });

  it('counts tags as YouTube does', () => {
    expect(youtubeTagsLength([])).toBe(0);
    expect(youtubeTagsLength(['ab', 'c d'])).toBe(2 + 1 + 5);
  });
});

describe('readChannelOptions', () => {
  it('survives anything that is stored', () => {
    for (const settings of [null, undefined, [], 'x', {}, { options: 1 }, { options: [] }]) {
      expect(readChannelOptions(settings)).toBeUndefined();
    }
    expect(
      readChannelOptions({
        clientNotes: [],
        options: { youtube: { title: 'T', privacy: 'friends', tags: 'no' }, pinterest: 'x' },
      })
    ).toEqual({ youtube: { title: 'T' } });
  });
});

describe('describeChannelOptions', () => {
  it('has no ids, and names a board only when its name is known', () => {
    expect(describeChannelOptions(undefined)).toEqual([]);
    expect(describeChannelOptions({ pinterest: { boardId: '123', title: 'T' } })).toEqual([
      { label: 'Title', value: 'T' },
    ]);
  });
});

describe('[HOLD] in a title', () => {
  it('holds the post back like in the text', () => {
    const post = (title: string) => ({
      content: 'Ready',
      settings: { options: { youtube: { title } } },
    });
    expect(hasHold([post('[HOLD: price] Film')])).toBe(true);
    expect(hasHold([post('Film')])).toBe(false);
  });
});

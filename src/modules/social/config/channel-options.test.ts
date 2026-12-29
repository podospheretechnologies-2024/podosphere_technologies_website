import { describe, expect, it } from 'vitest';
import {
  channelOptionsKey,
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
      { youtube: { privacy: 'public' as const } },
      { linkedin: { asDocument: false } },
      { pinterest: { carousel: false } },
      { pinterest: { boardName: 'Lamps' } },
      { instagram: { audioTitle: 'Song', audioArtist: 'Band', audioVolume: 50, videoVolume: 1 } },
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

  it('keeps a sound, and a volume only when it is not the full one', () => {
    const instagram = { audioId: '1', audioTitle: 'Song', audioVolume: 100, videoVolume: 20 };
    expect(cleanChannelOptions({ instagram })).toEqual({
      instagram: { audioId: '1', audioTitle: 'Song', videoVolume: 20 },
    });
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
    [{ instagram: { audioId: 'x'.repeat(65) } }, /./],
    [{ instagram: { audioId: '1', audioTitle: 'x'.repeat(151) } }, /./],
    [{ instagram: { audioId: '1', audioVolume: 0 } }, /./],
    [{ instagram: { audioId: '1', videoVolume: 101 } }, /./],
    [{ instagram: { audioId: '1', videoVolume: 1.5 } }, /./],
    ['text', /./],
  ])('refuses %#', (input, message) => {
    expect(problem(input)).toMatch(message);
  });

  it('counts tags as YouTube does', () => {
    expect(youtubeTagsLength([])).toBe(0);
    expect(youtubeTagsLength(['ab', 'c d'])).toBe(2 + 1 + 5);
  });
});

describe('channelOptionsKey', () => {
  it('changes with a carousel, and not with an answer that was already the usual one', () => {
    const title = { title: 'T' };
    const key = channelOptionsKey({ pinterest: title });
    expect(channelOptionsKey({ pinterest: { ...title, carousel: true } })).not.toBe(key);
    expect(channelOptionsKey({ pinterest: { ...title, carousel: false } })).toBe(key);
    expect(channelOptionsKey({ youtube: { privacy: 'public' } })).toBeUndefined();
  });

  it('changes with the sound and its volumes, not with what the sound is called', () => {
    const sound = { audioId: '1', audioTitle: 'Song', audioArtist: 'Band' };
    const key = channelOptionsKey({ instagram: sound });
    expect(key).toBe('{"instagram":{"audioId":"1"}}');
    expect(channelOptionsKey({ instagram: { ...sound, audioTitle: 'Song (live)' } })).toBe(key);
    expect(channelOptionsKey({ instagram: { ...sound, audioVolume: 100 } })).toBe(key);
    for (const change of [{ audioId: '2' }, { audioVolume: 50 }, { videoVolume: 50 }]) {
      expect(channelOptionsKey({ instagram: { ...sound, ...change } })).not.toBe(key);
    }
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
    expect(
      readChannelOptions({ options: { instagram: { audioId: 1, audioTitle: 'Song' } } })
    ).toBeUndefined();
  });
});

describe('describeChannelOptions', () => {
  it('has no ids, and names a board only when its name is known', () => {
    expect(describeChannelOptions(undefined)).toEqual([]);
    expect(describeChannelOptions({ pinterest: { boardId: '123', title: 'T' } })).toEqual([
      { label: 'Title', value: 'T' },
    ]);
  });

  it('says everything that changes what goes out', () => {
    const youtube = { privacy: 'private', tags: ['sale', 'coats'], synthetic: true } as const;
    expect(describeChannelOptions({ youtube: { ...youtube, tags: [...youtube.tags] } })).toEqual([
      { label: 'Visibility', value: 'Private' },
      { label: 'Tags', value: 'sale, coats' },
      { label: 'Made or changed with AI', value: 'Yes' },
    ]);
    for (const [madeForKids, value] of [
      [true, 'Yes'],
      [false, 'No'],
    ] as const) {
      expect(describeChannelOptions({ youtube: { madeForKids } })).toEqual([
        { label: 'Made for kids', value },
      ]);
    }
    expect(describeChannelOptions({ pinterest: { carousel: true } })).toEqual([
      { label: 'Shown as', value: 'Carousel of the first 5 images' },
    ]);
    expect(
      describeChannelOptions({
        instagram: { audioId: '1', audioTitle: 'Song', audioArtist: 'Band', videoVolume: 20 },
      })
    ).toEqual([
      { label: 'Sound', value: 'Song · Band' },
      { label: "Video's own volume", value: '20%' },
    ]);
    expect(describeChannelOptions({ instagram: { audioId: '1', audioVolume: 50 } })).toEqual([
      { label: 'Sound', value: 'Chosen on Instagram' },
      { label: 'Sound volume', value: '50%' },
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

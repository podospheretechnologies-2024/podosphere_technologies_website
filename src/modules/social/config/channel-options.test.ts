import { describe, expect, it } from 'vitest';
import {
  channelOptionsKey,
  channelOptionsSchema,
  cleanChannelOptions,
  describeChannelOptions,
  optionsForProvider,
  readChannelOptions,
  readInstagramUsername,
  withoutLostTags,
  withoutSound,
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

describe('the options of an Instagram post', () => {
  const tag = (username: string, mediaId = 'm1', at: object = { x: 0.5, y: 0.5 }) => ({
    mediaId,
    username,
    ...at,
  });
  const clean = (instagram: object) => cleanChannelOptions({ instagram })?.instagram;
  const problem = (instagram: object) =>
    channelOptionsSchema.safeParse({ instagram }).error?.issues[0]?.message;

  it('writes a name as Instagram does, also from the address of a profile', () => {
    for (const typed of [
      ' @Asha.Decor ',
      'asha.decor',
      'https://www.instagram.com/Asha.Decor/?hl=en',
      'instagram.com/asha.decor',
    ]) {
      expect(readInstagramUsername(typed)).toBe('asha.decor');
    }
  });

  it('cleans, sorts and drops doubles', () => {
    expect(clean({ collaborators: ['@Zoya', 'asha', ' ', 'zoya'] })).toEqual({
      collaborators: ['asha', 'zoya'],
    });
    const userTags = [
      tag('zoya', 'm2'),
      tag('@Zoya', 'm1', { x: 0.12345, y: 1 }),
      tag('asha', 'm1', {}),
      tag('ZOYA', 'm1'),
      tag(' '),
    ];
    expect(clean({ userTags })).toEqual({
      userTags: [
        { mediaId: 'm1', username: 'asha' },
        { mediaId: 'm1', username: 'zoya', x: 0.123, y: 1 },
        { mediaId: 'm2', username: 'zoya', x: 0.5, y: 0.5 },
      ],
    });
    expect(clean({ locationName: 'Shop' })).toBeUndefined();
    expect(clean({ collaborators: [], userTags: [], trial: undefined })).toBeUndefined();
  });

  it('keeps them without a sound, and a sound without them', () => {
    const others = { collaborators: ['asha'], locationId: 'p', trial: 'MANUAL' };
    expect(clean({ ...others, audioTitle: 'Song', videoVolume: 20 })).toEqual(others);
    const sound = { audioId: '1', audioTitle: 'Song', videoVolume: 20 };
    expect(clean({ ...others, ...sound })).toEqual({ ...others, ...sound });
    expect(withoutSound({ collaborators: ['asha'], ...sound })).toEqual({
      collaborators: ['asha'],
    });
  });

  it.each([
    [{ collaborators: ['a', 'b', 'c', 'd'] }, /up to 3 collaborators/],
    [{ collaborators: ['asha decor'] }, /only letters/],
    [{ collaborators: ['x'.repeat(31)] }, /only letters/],
    [{ collaborators: [{ $ne: 1 }] }, /./],
    [{ collaborators: 'asha' }, /./],
    [{ userTags: Array.from({ length: 21 }, (_, at) => tag(`n${at}`)) }, /up to 20 tagged/],
    [
      { userTags: Array.from({ length: 201 }, (_, at) => tag('a', `m${at}`)) },
      /up to 200 tagged people/,
    ],
    [{ userTags: [tag('a', 'm1', { x: 1.2, y: 0 })] }, /./],
    [{ userTags: [tag('a', 'm1', { x: 0.2 })] }, /both sides/],
    [{ userTags: [{ username: 'a' }] }, /./],
    [{ userTags: ['a'] }, /./],
    [{ trial: 'ALWAYS' }, /./],
    [{ locationId: 'x'.repeat(65) }, /./],
  ])('refuses %#', (instagram, message) => {
    expect(problem(instagram)).toMatch(message);
  });

  it('takes 20 people on each picture', () => {
    const many = ['m1', 'm2'].flatMap((id) =>
      Array.from({ length: 20 }, (_, at) => tag(`n${at}`, id))
    );
    expect(problem({ userTags: many })).toBeUndefined();
    const full = Array.from({ length: 200 }, (_, at) => tag(`n${at % 20}`, `m${at % 10}`));
    expect(problem({ userTags: full })).toBeUndefined();
  });

  it('refuses a very long list without comparing everybody with everybody', () => {
    let read = 0;
    const counted = Array.from({ length: 20_000 }, (_, at) => ({
      username: `n${at}`,
      x: 0.5,
      y: 0.5,
      get mediaId() {
        read += 1;
        return 'm1';
      },
    }));
    expect(problem({ userTags: counted })).toMatch(/up to 200 tagged people/);
    expect(read).toBeLessThan(10 * counted.length);
  });

  it('is a new version of the post when anything changes, but not the name of the place', () => {
    const post = {
      collaborators: ['asha', 'zoya'],
      userTags: [tag('asha')],
      locationId: 'p',
      locationName: 'Shop',
      trial: 'MANUAL' as const,
    };
    const key = channelOptionsKey({ instagram: post });
    const same = { ...post, collaborators: ['@Zoya', 'asha'], locationName: 'New shop' };
    expect(channelOptionsKey({ instagram: same })).toBe(key);
    for (const change of [
      { collaborators: ['asha'] },
      { userTags: [tag('asha', 'm1', { x: 0.6, y: 0.5 })] },
      { userTags: [tag('asha', 'm2')] },
      { locationId: 'q' },
      { trial: 'SS_PERFORMANCE' as const },
      { trial: undefined },
    ]) {
      expect(channelOptionsKey({ instagram: { ...post, ...change } })).not.toBe(key);
    }
  });

  it('loses the tags of a picture that is gone, and nothing else', () => {
    const instagram = { userTags: [tag('a'), tag('b', 'm2')], collaborators: ['asha'] };
    expect(withoutLostTags({ instagram }, ['m2', 'm3'])).toEqual({
      instagram: { userTags: [tag('b', 'm2')], collaborators: ['asha'] },
    });
    const options = { instagram };
    expect(withoutLostTags(options, ['m1', 'm2'])).toBe(options);
    expect(withoutLostTags(undefined, [])).toBeUndefined();
  });

  it('is said in words, without ids', () => {
    const lines = describeChannelOptions({
      instagram: {
        collaborators: ['asha', 'zoya'],
        userTags: [tag('asha', 'SECRET-1'), tag('asha', 'SECRET-2'), tag('ravi', 'SECRET-2')],
        locationId: 'SECRET-3',
        trial: 'MANUAL',
      },
    });
    expect(lines).toEqual([
      { label: 'Collaborators', value: '@asha, @zoya' },
      { label: 'Tagged people', value: '@asha, @ravi (on 2 slides)' },
      { label: 'Location', value: "The Page's own address" },
      { label: 'Trial reel', value: expect.stringMatching(/^Shown first to people who don't/) },
    ]);
    expect(JSON.stringify(lines)).not.toContain('SECRET');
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

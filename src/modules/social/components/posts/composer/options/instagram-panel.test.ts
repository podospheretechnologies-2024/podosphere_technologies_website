import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { hook, place } = vi.hoisted(() => ({ hook: vi.fn(), place: vi.fn() }));
vi.mock('../../../../hooks/use-instagram-audio', () => ({ useInstagramAudio: hook }));
vi.mock('../../../../hooks/use-instagram-location', () => ({ useInstagramLocation: place }));

import type { InstagramOptions, InstagramTag } from '../../../../config/channel-options';
import type { InstagramAudioItem } from '../../../../types/instagram-audio';
import type { ChannelItem } from '../../../../types/integration';
import type { PostMedia } from '../../../../types/post';
import { InstagramPanel, SoundList, soundLength, withSound } from './instagram-panel';
import { InstagramTagDialog } from './instagram-tag-dialog';

const integration = {
  id: 'channel-1',
  providerIdentifier: 'instagram',
  providerName: 'Instagram',
  name: 'lamps.india',
} as ChannelItem;
const file = (type: 'image' | 'video', format: PostMedia['format'] = 'post'): PostMedia => ({
  id: type,
  url: '/x',
  type,
  format,
  alt: null,
});
const song: InstagramAudioItem = {
  id: '1',
  title: 'Diwali Nights',
  artist: 'The Lamps',
  seconds: 75,
  cover: 'https://cdn.test/cover.jpg',
  previewUrl: 'https://cdn.test/song.mp4',
  kind: 'music',
};
const chosen: InstagramOptions = {
  audioId: '1',
  audioTitle: 'Diwali Nights',
  audioArtist: 'The Lamps',
};

function answer(sounds?: InstagramAudioItem[], error?: Error) {
  const data = sounds && { sounds };
  hook.mockReturnValue({ data, error, isValidating: !data && !error, mutate: vi.fn() });
}

const panel = (value: InstagramOptions, media: PostMedia[], disabled = false) =>
  renderToStaticMarkup(
    createElement(InstagramPanel, { value, onChange: () => {}, integration, media, disabled })
  );
const list = (query = '', chosenId?: string) =>
  renderToStaticMarkup(
    createElement(SoundList, {
      integrationId: 'channel-1',
      kind: 'music',
      query,
      chosenId,
      onUse: () => {},
      disabled: false,
    })
  );

beforeEach(() => {
  hook.mockReset();
  answer([song]);
  place.mockReset();
  place.mockReturnValue({ data: { location: null }, isValidating: false, mutate: vi.fn() });
});

describe('InstagramPanel', () => {
  it('offers no sound when the post is not one video for a reel', () => {
    for (const media of [
      [file('image')],
      [file('video'), file('image')],
      [file('video', 'story')],
    ]) {
      const out = panel({}, media);
      expect(out).toContain('attach one video that is not a story');
      expect(out).not.toContain('Choose a sound');
    }
  });

  it('only asks for a file when there is none', () => {
    const out = panel({}, []);
    expect(out).toContain('Attach a picture or a video first');
    expect(out).not.toContain('<button');
  });

  it('offers a sound for one video, and asks Instagram for nothing until the list is opened', () => {
    const out = panel({}, [file('video')]);
    expect(out).toContain('Choose a sound');
    expect(out).toContain('plays only on Instagram');
    expect(out).not.toContain('type="range"');
    expect(hook).not.toHaveBeenCalled();
  });

  it('shows the chosen sound with its volumes', () => {
    const out = panel({ ...chosen, videoVolume: 20 }, [file('video', 'reel')]);
    expect(out).toContain('Diwali Nights · The Lamps');
    expect(out).toContain('>Change</button>');
    expect(out).toContain('>Remove</button>');
    expect(out).toContain('>100%<');
    expect(out).toContain('>20%<');
    expect(out).not.toContain('role="alert"');
  });

  it('keeps a chosen sound visible and removable when the video is gone', () => {
    const out = panel(chosen, []);
    expect(out).toContain('Diwali Nights · The Lamps');
    expect(out).toContain('>Remove</button>');
    expect(out).toContain('needs one video as a reel');
    expect(out).not.toContain('>Change</button>');
    expect(out).not.toContain('type="range"');
  });

  it('has nothing to press while the post is saved', () => {
    const controls = panel(chosen, [file('video')], true).match(/<(button|input)[^>]*>/g)!;
    expect(controls).toHaveLength(11);
    for (const control of controls) expect(control).toContain('disabled=""');
  });
});

describe('the other options of an Instagram post', () => {
  const tag = (mediaId: string, username = 'ravi') => ({ mediaId, username, x: 0.5, y: 0.5 });
  const shop = { id: 'page-1', name: 'Clay House', address: 'MI Road, Jaipur' };
  const found = (location: typeof shop | null) =>
    place.mockReturnValue({ data: { location }, isValidating: false, mutate: vi.fn() });
  const sections = (out: string) =>
    [...out.matchAll(/role="group" aria-label="([^"]+)"/g)].map(([, name]) => name);

  it.each<[string, PostMedia[], string[]]>([
    ['a picture', [file('image')], ['Collaborators', 'Tag people', 'Location']],
    ['a carousel', [file('image'), file('video')], ['Collaborators', 'Tag people', 'Location']],
    ['a story', [file('image', 'story')], ['Tag people']],
    [
      'a reel',
      [file('video')],
      ['Collaborators', 'Tag people', 'Location', 'Trial reel', 'Sound from Instagram'],
    ],
  ])('are those that %s can have', (_what, media, expected) => {
    expect(sections(panel({}, media))).toEqual(expected);
  });

  it('say why something is missing', () => {
    const out = panel({}, [file('image', 'story')]);
    expect(out).toContain('Instagram stories cannot have collaborators or a location.');
    expect(panel({}, [file('video'), file('video')])).toContain('no tags on videos in a carousel');
  });

  it('stay visible with the reason when the files no longer fit', () => {
    const out = panel({ collaborators: ['asha'], trial: 'MANUAL' }, [file('image', 'story')]);
    expect(sections(out)).toEqual(['Collaborators', 'Tag people', 'Trial reel']);
    expect(out).toContain('aria-label="Remove @asha"');
    expect(out).not.toContain('aria-label="Add a collaborator"');
    expect(out).toContain('story cannot have collaborators');
    expect(out).toContain('Turn the trial off');
  });

  it('say what an invitation means, and take no fourth name', () => {
    const names = ['asha', 'ravi', 'zoya'];
    expect(panel({ collaborators: names.slice(1) }, [file('image')])).toMatch(
      /accept it on Instagram.*repeats invites them again.*cannot check a name beforehand/
    );
    expect(panel({ collaborators: names }, [file('image')])).not.toContain('Add a collaborator');
  });

  it('do not mix a trial and collaborators', () => {
    const trial = panel({ trial: 'SS_PERFORMANCE' }, [file('video')]);
    expect(trial).toContain('Not with a trial reel');
    expect(trial).toContain('Shown first to people who don&#x27;t follow you. If it does well');
    const invited = panel({ collaborators: ['asha'] }, [file('video')]);
    expect(invited).toContain('Not together with collaborators');
    expect(invited).toMatch(/role="radio"[^>]*disabled=""[^>]*>I decide/);
  });

  it('list who is on which slide', () => {
    const media = [
      { ...file('image'), id: 'a' },
      { ...file('image'), id: 'b' },
    ];
    const out = panel({ userTags: [tag('b'), tag('b', 'asha')] }, media);
    expect(out).toMatch(/Slide 2: <\/span>@ravi, @asha/);
    expect(out).not.toContain('Slide 1:');
    expect(out).toContain('Change tags');
  });

  it('offer the place only when the Page has an address', () => {
    expect(panel({}, [file('image')])).toContain('Facebook Page has no address');
    found(shop);
    const out = panel({ locationId: 'page-1', locationName: 'Clay House' }, [file('image')]);
    expect(out).toContain('Use Clay House&#x27;s location');
    expect(out).toMatch(/type="checkbox"[^>]*checked=""/);
    expect(place).toHaveBeenLastCalledWith('channel-1', true);
  });

  it('do not keep the place of a Page that is no longer connected without a word', () => {
    found({ ...shop, id: 'page-2' });
    const out = panel({ locationId: 'page-1', locationName: 'Old house' }, [file('image')]);
    expect(out).toContain('Old house');
    expect(out).toContain('no longer the address');
    expect(out).not.toContain('type="checkbox"');
  });

  it('ask for no address on a story', () => {
    panel({}, [file('image', 'story')]);
    expect(place).not.toHaveBeenCalled();
  });
});

describe('InstagramTagDialog', () => {
  const picture = (id: string, slide: number) => ({ media: { ...file('image'), id }, slide });
  const dialog = (tags: InstagramTag[], pictures = [picture('a', 1), picture('c', 3)]) =>
    renderToStaticMarkup(
      createElement(InstagramTagDialog, { pictures, tags, onSave: () => {}, onClose: () => {} })
    );
  const tag = { mediaId: 'a', username: 'asha', x: 0.25, y: 0.8 };

  it('shows one picture with its pins, names and places', () => {
    const out = dialog([tag, { ...tag, mediaId: 'c', username: 'ravi' }]);
    expect(out).toContain('left:25%;top:80%');
    expect(out).toContain('aria-label="Tag 1, asha: 25% from the left, 80% from the top"');
    expect(out).toContain('value="asha"');
    // Without this a finger on a pin scrolls the page instead of moving the pin.
    expect(out).toMatch(/aria-label="Tag 1,[^>]*touch-none/);
    expect(out).not.toContain('value="ravi"');
    expect(out).toMatch(/aria-pressed="true" aria-label="Slide 1, 1 tagged"/);
    expect(out).toContain('aria-label="Slide 3, 1 tagged"');
  });

  it('has nothing to switch for one picture, and stops at 20 people', () => {
    const many = Array.from({ length: 20 }, (_, at) => ({ ...tag, username: `n${at}` }));
    const out = dialog(many, [picture('a', 1)]);
    expect(out).not.toContain('aria-pressed');
    expect(out).toMatch(/<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*Add tag/);
    expect(out).toContain('up to 20 people');
  });
});

describe('SoundList', () => {
  it('lists the trending sounds, or the ones that were searched for', () => {
    const out = list();
    expect(hook).toHaveBeenCalledWith('channel-1', 'music', '');
    expect(out).toContain('Trending on Instagram now');
    expect(out).toContain('The Lamps · 1:15');
    expect(out).toContain('aria-label="Play Diwali Nights"');
    expect(out).toContain('aria-label="Use Diwali Nights"');
    expect(list('lamp')).toContain('Results for &quot;lamp&quot;');
    expect(list('', '1')).toContain('Diwali Nights is chosen');
  });

  it('copes with a sound that only has an id', () => {
    answer([{ ...song, title: null, artist: null, seconds: null, cover: null, previewUrl: null }]);
    const out = list();
    expect(out).toContain('Sound without a title');
    expect(out).not.toContain('aria-label="Play');
    expect(out).not.toContain('<img');
  });

  it('says when it loads, fails or finds nothing', () => {
    answer();
    expect(list()).toContain('Loading sounds…');
    answer(undefined, new Error('Instagram is busy.'));
    expect(list()).toContain('Could not load the sounds. Instagram is busy.');
    expect(list()).toContain('Try again');
    answer([]);
    expect(list('x')).toContain('No sounds found');
    expect(list()).toContain('no trending sounds');
  });
});

describe('picking a sound', () => {
  it('keeps the volumes and forgets the name of the sound before', () => {
    const untitled = { ...song, id: '2', title: null, artist: null };
    expect(withSound({ ...chosen, videoVolume: 20 }, untitled)).toEqual({
      audioId: '2',
      videoVolume: 20,
    });
    expect(withSound({}, song)).toEqual(chosen);
  });

  it('writes the length in minutes and seconds', () => {
    expect([5, 60, 75, 600].map(soundLength)).toEqual(['0:05', '1:00', '1:15', '10:00']);
  });
});

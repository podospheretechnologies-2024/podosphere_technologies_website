import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { hook } = vi.hoisted(() => ({ hook: vi.fn() }));
vi.mock('../../../../hooks/use-instagram-audio', () => ({ useInstagramAudio: hook }));

import type { InstagramOptions } from '../../../../config/channel-options';
import type { InstagramAudioItem } from '../../../../types/instagram-audio';
import type { ChannelItem } from '../../../../types/integration';
import type { PostMedia } from '../../../../types/post';
import { InstagramPanel, SoundList, soundLength, withSound } from './instagram-panel';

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
});

describe('InstagramPanel', () => {
  it('only gives a hint when the post is not one video for a reel', () => {
    for (const media of [
      [],
      [file('image')],
      [file('video'), file('image')],
      [file('video', 'story')],
    ]) {
      const out = panel({}, media);
      expect(out).toContain('attach one video that is not a story');
      expect(out).not.toContain('<button');
    }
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
    expect(controls).toHaveLength(4);
    for (const control of controls) expect(control).toContain('disabled=""');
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

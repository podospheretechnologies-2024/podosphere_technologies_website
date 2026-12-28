import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { hook } = vi.hoisted(() => ({ hook: vi.fn() }));
vi.mock('../../../../hooks/use-pinterest-boards', () => ({ usePinterestBoards: hook }));

import type { PinterestOptions } from '../../../../config/channel-options';
import type { ChannelItem } from '../../../../types/integration';
import type { PinterestBoardsResponse } from '../../../../types/pinterest';
import type { PostMedia } from '../../../../types/post';
import { PinterestPanel } from './pinterest-panel';

const integration = {
  id: 'channel-1',
  providerIdentifier: 'pinterest',
  providerName: 'Pinterest',
  name: 'Lamps India',
} as ChannelItem;
const file = (type: 'image' | 'video'): PostMedia => ({ id: type, url: '/x', type, alt: null });
const list: PinterestBoardsResponse = {
  boards: [
    { id: '1', name: 'Lamps' },
    { id: '2', name: 'Chairs' },
  ],
  more: false,
  defaultBoardId: '2',
};

function answer(data?: PinterestBoardsResponse, error?: Error) {
  hook.mockReturnValue({ data, error, isValidating: !data && !error, mutate: vi.fn() });
}

const html = (value: PinterestOptions = {}, media: PostMedia[] = []) =>
  renderToStaticMarkup(
    createElement(PinterestPanel, {
      value,
      onChange: () => {},
      integration,
      media,
      disabled: false,
    })
  );
const selected = (markup: string) => /<option[^>]* selected=""[^>]*>([^<]*)</.exec(markup)?.[1];

beforeEach(() => answer(list));

describe('the board of a pin', () => {
  it('lists the boards of this channel and says which one is used without a choice', () => {
    const out = html();
    expect(hook).toHaveBeenCalledWith('channel-1');
    expect(selected(out)).toBe('Usual board: Chairs');
    expect(out).toContain('>Lamps</option>');
  });

  it('shows the picked board', () => {
    expect(selected(html({ boardId: '1', boardName: 'Old name' }))).toBe('Lamps');
  });

  it('keeps the saved board while the list loads and when it fails', () => {
    answer();
    const loading = html({ boardId: '9', boardName: 'Summer' });
    expect(selected(loading)).toBe('Summer');
    expect(loading).toContain('Loading boards…');

    answer(undefined, new Error('Pinterest is busy.'));
    const failed = html({ boardId: '9', boardName: 'Summer' });
    expect(selected(failed)).toBe('Summer');
    expect(failed).toContain('Could not load the boards. Pinterest is busy.');
    expect(failed).toContain('Try again');
  });

  it('warns when the saved board is gone, but not when the list is cut off', () => {
    const saved = { boardId: '9', boardName: 'Summer' };
    expect(html(saved)).toContain('no longer lists this board');
    answer({ ...list, more: true });
    expect(html(saved)).not.toContain('no longer lists this board');
  });

  it('says when there are no boards', () => {
    answer({ boards: [], more: false, defaultBoardId: null });
    expect(html()).toContain('has no public boards');
  });
});

describe('the other fields', () => {
  it('count title and alt text', () => {
    const out = html({ title: 'Lamp', altText: 'A lamp', link: 'https://a.in' });
    expect(out).toContain('>4/100<');
    expect(out).toContain('>6/500<');
    expect(out).toContain('value="https://a.in"');
  });

  it('say what the attached files become', () => {
    expect(html({}, [file('image')])).not.toContain('Goes out as');
    expect(html({}, [file('video')])).toContain('from the first second');
    expect(html({}, [file('video'), file('image')])).toContain('the first image is its cover');
  });

  it('offer a carousel for several images, and only do it when asked', () => {
    const images = (count: number) => Array.from({ length: count }, () => file('image'));
    const offer = 'Post all images as a carousel';
    const off = html({}, images(2));
    expect(off).toContain(offer);
    expect(off).toContain('Only the first image goes out');
    expect(off).not.toContain('checked=""');

    const on = html({ carousel: true }, images(6));
    expect(on).toContain('checked=""');
    expect(on).toContain('with the first 5 images');
    expect(on).not.toContain('Only the first image');

    expect(html({}, images(1))).not.toContain(offer);
    expect(html({}, [file('video'), ...images(2)])).not.toContain(offer);
    // Can still be switched off after images were removed.
    expect(html({ carousel: true }, images(1))).toContain(offer);
  });
});

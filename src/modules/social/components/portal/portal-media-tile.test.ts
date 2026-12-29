import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PortalMediaTile, type PortalMediaTileItem } from './portal-media-tile';

const tile = (item: Partial<PortalMediaTileItem>) =>
  renderToStaticMarkup(
    createElement(PortalMediaTile, {
      item: { name: 'Shop', url: '/files/shop', type: 'image', thumbnailUrl: null, ...item },
    })
  );

describe('PortalMediaTile', () => {
  it('shows a video as a video, and its picture when there is one', () => {
    const video = tile({ type: 'video', url: '/files/shop.mp4' });
    expect(video).toContain('<video src="/files/shop.mp4#t=0.1"');
    expect(video).not.toContain('<img');
    const withPicture = tile({ type: 'video', url: '/files/shop.mp4', thumbnailUrl: '/t.jpg' });
    expect(withPicture).toContain('<img src="/t.jpg"');
    expect(withPicture).not.toContain('<video');
    expect(tile({})).toContain('<img src="/files/shop"');
  });
});

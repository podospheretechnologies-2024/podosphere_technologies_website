import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  PICTURE_FORMAT_INFO,
  PICTURE_FORMATS,
  PRODUCT_LAYOUTS,
  PRODUCT_LOOKS,
} from '../../../config/product-post';
import type { ProductCard } from '../../../lib/product-card';
import { PICTURE_FRAMES, renderProductPicture, type ProductPictureInput } from './product-picture';
import { readPhoto, type ProductPhoto } from './product-photo';

const card: ProductCard = {
  name: 'Clay vase',
  price: '₹799',
  from: false,
  oldPrice: '₹999',
  percent: 20,
  isNew: true,
  soldOut: false,
};
const brand = {
  brandName: 'Test Brand',
  logoDataUri: null,
  primary: '#17423B',
  accent: '#F2B84B',
  text: '#FFFFFF',
  mutedText: '#DDDDDD',
};
const photoOf = async (background: string): Promise<ProductPhoto> =>
  readPhoto(
    await sharp({ create: { width: 900, height: 900, channels: 4, background } })
      .composite([
        {
          input: Buffer.from(
            '<svg width="300" height="500"><rect width="300" height="500" fill="#c33"/></svg>'
          ),
        },
      ])
      .png()
      .toBuffer()
  );
const input = (part: Partial<ProductPictureInput>): ProductPictureInput => ({
  card,
  photo: null,
  layout: 'price-card',
  look: 'brand',
  format: 'feed',
  brand,
  ...part,
});

describe('renderProductPicture', () => {
  it('draws every layout, look and format as a JPEG of the exact size', async () => {
    const photos = [await photoOf('#00000000'), await photoOf('#8899aa'), null];
    let turn = 0;
    for (const layout of PRODUCT_LAYOUTS) {
      for (const look of PRODUCT_LOOKS) {
        for (const format of PICTURE_FORMATS) {
          const photo = photos[(turn += 1) % photos.length];
          const { data } = await renderProductPicture(
            input({ layout, look, format, photo, coupon: 'SAVE10' })
          );
          const meta = await sharp(data).metadata();
          const { width, height } = PICTURE_FORMAT_INFO[format];
          expect([meta.format, meta.width, meta.height]).toEqual(['jpeg', width, height]);
          expect([meta.exif, meta.icc, meta.xmp, meta.iptc]).toEqual([
            undefined,
            undefined,
            undefined,
            undefined,
          ]);
        }
      }
    }
  }, 60_000);

  it('keeps the text of a story and a feed picture where Instagram shows it', async () => {
    expect(PICTURE_FRAMES.story.top).toBeGreaterThanOrEqual(250);
    expect(1920 - PICTURE_FRAMES.story.bottom).toBeGreaterThanOrEqual(340);
    // The profile grid cuts a 4:5 picture to 3:4.
    const cut = (1080 - 1350 * 0.75) / 2;
    expect(PICTURE_FRAMES.feed.left).toBeGreaterThan(cut);
    expect(1080 - PICTURE_FRAMES.feed.right).toBeGreaterThan(cut);

    // Nothing but the plain background above and below on a story without a photo to bleed.
    const { data } = await renderProductPicture(
      input({ format: 'story', layout: 'price-card', photo: await photoOf('#00000000') })
    );
    for (const top of [0, 1600]) {
      const strip = await sharp(data)
        .extract({ left: 0, top, width: 1080, height: 200 })
        .png()
        .toBuffer();
      const { channels } = await sharp(strip).stats();
      for (const channel of channels) expect(channel.max - channel.min).toBeLessThan(12);
    }
  });

  it('writes a Hindi name without missing letters', async () => {
    const name = 'हल्दी चंदन उबटन, 200 ग्राम';
    const { warnings } = await renderProductPicture(
      input({ card: { ...card, name }, language: 'hindi', photo: await photoOf('#8899aa') })
    );
    expect(warnings).toEqual([]);
  });

  it('says when a name is cut, a letter is missing, or the photo is missing or small', async () => {
    const warn = async (part: Partial<ProductPictureInput>) =>
      (await renderProductPicture(input(part))).warnings.join(' ');
    const photo = await photoOf('#8899aa');
    const long = { ...card, name: 'Hand painted terracotta flower vase '.repeat(8) };
    for (const layout of PRODUCT_LAYOUTS) {
      expect(await warn({ card: long, layout, photo })).toMatch(/too long .* is cut/);
    }
    expect(await warn({ card: { ...card, name: 'Vase 你' }, photo })).toMatch(/cannot draw 你/);
    expect(await warn({})).toMatch(/no photo/);
    expect(await warn({ photo: { ...photo, width: 300, height: 300 } })).toMatch(/small/);
  });

  it('goes on after a picture that failed', async () => {
    const broken = { ...(await photoOf('#8899aa')), data: Buffer.from('no picture') };
    const [bad, good] = await Promise.allSettled([
      renderProductPicture(input({ photo: broken })),
      renderProductPicture(input({})),
    ]);
    expect([bad.status, good.status]).toEqual(['rejected', 'fulfilled']);
  });
});

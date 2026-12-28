import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  PICTURE_FORMAT_INFO,
  PICTURE_FORMATS,
  PRODUCT_LAYOUTS,
  PRODUCT_LOOKS,
} from '../../../config/product-post';
import { formatPrice, type ProductCard } from '../../../lib/product-card';
import { cleanText } from '../../ai-team/slides/clean-text';
import { PICTURE_FRAMES, renderProductPicture, type ProductPictureInput } from './product-picture';
import { readPhoto, type ProductPhoto } from './product-photo';

const card: ProductCard = {
  name: 'Clay vase',
  product: 'Clay vase',
  variant: null,
  mixed: false,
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
      input({
        card: { ...card, product: name },
        language: 'hindi',
        photo: await photoOf('#8899aa'),
      })
    );
    expect(warnings).toEqual([]);
  });

  it('says when a name is cut, a letter is missing, or the photo is missing or small', async () => {
    const warn = async (part: Partial<ProductPictureInput>) =>
      (await renderProductPicture(input(part))).warnings.join(' ');
    const photo = await photoOf('#8899aa');
    const long = { ...card, product: 'Hand painted terracotta flower vase '.repeat(8) };
    for (const layout of PRODUCT_LAYOUTS) {
      expect(await warn({ card: long, layout, photo })).toMatch(/too long .* is cut/);
    }
    expect(await warn({ card: { ...card, product: 'Vase 你' }, photo })).toMatch(/cannot draw 你/);
    expect(await warn({})).toMatch(/no photo/);
    // What counts is how far the photo is blown up: a long, narrow one is as soft as a tiny one.
    for (const [width, height] of [
      [300, 300],
      [400, 2000],
    ]) {
      expect(await warn({ photo: { ...photo, width, height } })).toMatch(/small/);
    }
    expect(await warn({ photo })).toBe('');
  });

  it('can draw the price of every currency', () => {
    for (const currency of Intl.supportedValuesOf('currency')) {
      for (const amount of [1234, 1234.5]) {
        expect(cleanText(formatPrice(amount, currency)).missing).toEqual([]);
      }
    }
  });

  it('shows the variant, also when the name is far too long', async () => {
    const photo = await photoOf('#8899aa');
    const draw = async (part: Partial<ProductCard>, pictureName?: string) =>
      renderProductPicture(input({ card: { ...card, ...part }, photo, pictureName }));
    const same = async (one: Promise<{ data: Buffer }>, other: Promise<{ data: Buffer }>) =>
      (await one).data.equals((await other).data);
    expect(await same(draw({ variant: 'Single' }), draw({ product: 'Clay vase, Single' }))).toBe(
      true
    );
    const product = 'Hand painted terracotta flower vase '.repeat(8);
    expect(await same(draw({ product, variant: 'Single' }), draw({ product }))).toBe(false);
    expect(
      await same(draw({ product, variant: 'Single' }), draw({ product, variant: 'Double' }))
    ).toBe(false);
    expect((await draw({ product, variant: 'Single' })).warnings.join()).toMatch(/is cut/);
    // A person's own name replaces the product's, and the variant stays.
    expect(
      await same(draw({ product, variant: 'Single' }, 'Vase'), draw({ product: 'Vase, Single' }))
    ).toBe(true);
    expect((await draw({ product: 'சேலை', variant: 'சிவப்பு' }, 'Saree')).warnings.join()).toMatch(
      /only true of “சிவப்பு”/
    );
  });

  it('keeps a long brand name inside a new arrival, and draws no empty label', async () => {
    const photo = await photoOf('#404040');
    const top = async (brandName: string) => {
      const { data } = await renderProductPicture(
        input({ layout: 'new-arrival', photo, brand: { ...brand, brandName } })
      );
      const { data: pixels, info } = await sharp(data)
        .extract({ left: 0, top: 100, width: 1080, height: 1 })
        .raw()
        .toBuffer({ resolveWithObject: true });
      const white = Array.from({ length: info.width }, (_, x) => x).filter(
        (x) => pixels[x * info.channels] > 240
      );
      return white.length ? [white[0], white[white.length - 1]] : null;
    };
    const [left, right] = (await top('The Very Long Name of a Handicraft House '.repeat(3)))!;
    expect(left).toBeGreaterThanOrEqual(PICTURE_FRAMES.feed.left);
    expect(right).toBeLessThanOrEqual(PICTURE_FRAMES.feed.right);
    expect(await top('')).toBeNull();
    expect(await top('பட்டு')).toBeNull();
  });
});

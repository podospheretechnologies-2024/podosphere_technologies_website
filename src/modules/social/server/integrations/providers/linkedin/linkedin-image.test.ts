import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { ImagePageError } from './images-to-pdf';
import { linkedinImage } from './linkedin-image';

const picture = (alpha?: number) =>
  sharp({
    create: {
      width: 40,
      height: 30,
      channels: alpha === undefined ? 3 : 4,
      background: { r: 200, g: 30, b: 30, alpha },
    },
  });
const file = (mimeType: string, data: Buffer) => ({ mimeType, read: async () => data });

describe('linkedinImage', () => {
  it('leaves what LinkedIn takes as it is', async () => {
    const data = Buffer.from('any bytes');
    for (const type of ['image/jpeg', 'image/png', 'image/gif', 'application/octet-stream']) {
      expect(await linkedinImage(file(type, data))).toEqual({ data, mimeType: type });
    }
  });

  it('makes a JPEG of another type, and a PNG when it can be see-through', async () => {
    for (const [mimeType, data, format] of [
      ['image/webp', await picture().webp().toBuffer(), 'jpeg'],
      ['image/avif', await picture().avif().toBuffer(), 'jpeg'],
      ['image/tiff', await picture().tiff().toBuffer(), 'jpeg'],
      ['image/webp', await picture(0.5).webp().toBuffer(), 'png'],
    ] as const) {
      const out = await linkedinImage(file(mimeType, data));
      expect(out.mimeType).toBe(`image/${format}`);
      expect(await sharp(out.data).metadata()).toMatchObject({ format, width: 40, height: 30 });
    }
  });

  it('says so when it cannot read the file', async () => {
    await expect(linkedinImage(file('image/webp', Buffer.from('x')))).rejects.toThrow(
      ImagePageError
    );
  });
});

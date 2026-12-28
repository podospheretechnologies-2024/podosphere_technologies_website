import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { ImagePageError, imagesToPdf } from './images-to-pdf';

const picture = (width: number, height: number) =>
  sharp({
    create: { width, height, channels: 4, background: { r: 200, g: 30, b: 30, alpha: 0.5 } },
  });
const file = (data: Buffer | Promise<Buffer>) => ({ read: async () => data });

/** Follows the PDF's own table to every object, the way a reader does. */
function objectsOf(pdf: Buffer): string[] {
  const text = pdf.toString('latin1');
  const start = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(text)![1]);
  const [, count] = /^xref\n0 (\d+)\n/.exec(text.slice(start))!;
  const entries = [...text.slice(start).matchAll(/(\d{10}) 00000 n \n/g)];
  expect(entries).toHaveLength(Number(count) - 1);
  return entries.map(([, offset], index) => {
    const object = text.slice(Number(offset));
    expect(object.startsWith(`${index + 1} 0 obj\n`)).toBe(true);
    return object.slice(0, object.indexOf('endobj'));
  });
}

describe('imagesToPdf', () => {
  it('makes one page per image, in order and in the shape of the image', async () => {
    const pdf = await imagesToPdf(
      [
        file(picture(400, 500).png().toBuffer()),
        file(picture(1600, 900).webp().toBuffer()),
        file(picture(300, 300).jpeg().toBuffer()),
      ],
      'दीवाली (offer)'
    );
    const objects = objectsOf(pdf);
    expect(objects[1]).toContain('/Count 3 /Kids [4 0 R 7 0 R 10 0 R]');
    expect([3, 6, 9].map((at) => /MediaBox \[(.*?)\]/.exec(objects[at])![1])).toEqual([
      '0 0 864.00 1080.00',
      '0 0 1080.00 607.50',
      '0 0 1080.00 1080.00',
    ]);
    const title = /\/Title <FEFF(\w+)>/.exec(objects[2])![1];
    expect(Buffer.from(title, 'hex').swap16().toString('utf16le')).toBe('दीवाली (offer)');
  });

  it('has the length of every stream right and holds real JPEG files', async () => {
    const pdf = await imagesToPdf([file(picture(40, 50).png().toBuffer())], 'T');
    const text = pdf.toString('latin1');
    const [head] = /\/Length (\d+) >>\nstream\n(?=\xFF\xD8)/.exec(text)!;
    const from = text.indexOf(head) + head.length;
    const jpeg = pdf.subarray(from, from + Number(/\d+/.exec(head)![0]));
    expect(await sharp(jpeg).metadata()).toMatchObject({ format: 'jpeg', width: 40, height: 50 });
    expect(text.slice(from + jpeg.length).startsWith('\nendstream')).toBe(true);
  });

  it('turns phone pictures upright and makes big ones smaller', async () => {
    const phone = picture(3000, 2000).flatten().jpeg().withMetadata({ orientation: 6 }).toBuffer();
    const [, , , page, , image] = objectsOf(await imagesToPdf([file(phone)], 'T'));
    expect(image).toContain('/Width 1365 /Height 2048');
    expect(page).toContain('/MediaBox [0 0 719.82 1080.00]');
  });

  it('names the picture that is damaged, and works again afterwards', async () => {
    const good = file(picture(20, 20).png().toBuffer());
    const broken = imagesToPdf([good, file(Buffer.from('not a picture'))], 'T');
    const next = imagesToPdf([good], 'T');
    await expect(broken).rejects.toThrow(ImagePageError);
    await expect(broken).rejects.toThrow(/^Image 2 /);
    expect(objectsOf(await next)).toHaveLength(6);
  });

  it('reads one picture at a time', async () => {
    const data = await picture(20, 20).png().toBuffer();
    let open = 0;
    let most = 0;
    const slow = {
      read: async () => {
        most = Math.max(most, ++open);
        await new Promise((resolve) => setTimeout(resolve, 5));
        open--;
        return data;
      },
    };
    await Promise.all([imagesToPdf([slow, slow], 'A'), imagesToPdf([slow, slow], 'B')]);
    expect(most).toBe(1);
  });
});

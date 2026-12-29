import sharp from 'sharp';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/public-fetch', async (load) => ({
  ...(await load<object>()),
  fetchPublicUrl: vi.fn(),
}));

import { fetchPublicUrl } from '@/shared/server/public-fetch';
import { productPhoto, readPhoto } from './product-photo';

const web = vi.mocked(fetchPublicUrl);
let next = 0;
/** Another address every time, because photos are kept for some minutes. */
const address = () => `https://cdn.shopify.com/s/files/${(next += 1)}.jpg?v=1`;
const answer = (body: Buffer | string | null, init: ResponseInit = {}) => {
  const response = new Response(body === null ? null : new Uint8Array(Buffer.from(body)), {
    headers: { 'content-type': 'image/jpeg' },
    ...init,
  });
  web.mockResolvedValue({ url: new URL('https://cdn.shopify.com'), response });
};
const picture = (background: string, format: 'jpeg' | 'png' | 'webp' | 'gif' = 'jpeg') =>
  sharp({ create: { width: 800, height: 800, channels: 4, background } })
    .composite([
      {
        input: Buffer.from('<svg width="200" height="300"><rect width="200" height="300"/></svg>'),
      },
    ])
    .toFormat(format)
    .toBuffer();

beforeEach(() => web.mockReset());

describe('productPhoto', () => {
  it('only loads photos from Shopify’s image server', async () => {
    for (const url of [
      'http://cdn.shopify.com/a.jpg',
      'https://cdn.shopify.com.evil.example/a.jpg',
      'https://evil.example/cdn.shopify.com/a.jpg',
      'https://user:pass@cdn.shopify.com/a.jpg',
      'https://cdn.shopify.com:8443/a.jpg',
      'http://169.254.169.254/latest',
      'file:///etc/passwd',
      'not an address',
    ]) {
      await expect(productPhoto(url)).rejects.toMatchObject({ status: 422 });
    }
    expect(web).not.toHaveBeenCalled();
  });

  it('follows no redirect', async () => {
    answer(null, { status: 302, headers: { location: 'http://127.0.0.1/' } });
    await expect(productPhoto(address())).rejects.toMatchObject({ status: 502 });
    expect(web.mock.calls[0][1]).toMatchObject({ maxRedirects: 0, timeoutMs: 8000 });
  });

  it('refuses other types, by their header and by their bytes', async () => {
    answer('<html>', { headers: { 'content-type': 'text/html' } });
    await expect(productPhoto(address())).rejects.toMatchObject({ status: 422 });
    answer('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>');
    await expect(productPhoto(address())).rejects.toMatchObject({ status: 422 });
    answer(await picture('#fff', 'gif'));
    await expect(productPhoto(address())).rejects.toMatchObject({ status: 422 });
  });

  it('refuses more than 8 MB', async () => {
    answer(Buffer.alloc(8 * 1024 * 1024 + 1));
    await expect(productPhoto(address())).rejects.toThrow(/8 MB/);
  });

  it('asks Shopify once for the same photo, and again after a failure', async () => {
    const url = address();
    web.mockRejectedValueOnce(new Error('offline'));
    await expect(productPhoto(url)).rejects.toMatchObject({ status: 502 });
    answer(await picture('#888'));
    const [first, second] = await Promise.all([productPhoto(url), productPhoto(url)]);
    expect(first).toBe(second);
    expect(web).toHaveBeenCalledTimes(2);
    expect(web.mock.calls[1][0]).toContain('v=1&width=2000');
  });
});

describe('readPhoto', () => {
  it('shows a product on white whole, without its wide empty edge', async () => {
    const photo = await readPhoto(await picture('#ffffff'));
    expect(photo).toMatchObject({ mode: 'contain', backdrop: '#FFFFFF' });
    expect(photo.width).toBeLessThan(240);
  });

  it('knows a see-through photo and a real one', async () => {
    const clear = await readPhoto(await picture('#00000000', 'png'));
    expect(clear).toMatchObject({ mode: 'contain', backdrop: null });
    expect(await readPhoto(await picture('#a07040'))).toMatchObject({ mode: 'cover', width: 800 });
  });
});

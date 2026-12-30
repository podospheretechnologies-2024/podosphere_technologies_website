import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('./storage.factory', () => ({
  getStorage: () => ({ readPrivate: async () => Buffer.from('0123456789') }),
}));

import { privateFileResponse } from './private-file-response';

const file = { key: 'k', name: 'call.ogg', plainName: 'call.ogg', mimeType: 'audio/ogg' };
const ask = async (range?: string | null) => {
  const response = await privateFileResponse(file, range === undefined ? {} : { range });
  return {
    status: response.status,
    text: await response.text(),
    part: response.headers.get('content-range'),
    ranges: response.headers.get('accept-ranges'),
    length: response.headers.get('content-length'),
  };
};

describe('a private file', () => {
  it('comes whole, and never into a cache', async () => {
    expect(await ask()).toEqual({
      status: 200,
      text: '0123456789',
      part: null,
      ranges: null,
      length: '10',
    });
    const { headers } = await privateFileResponse(file);
    expect(headers.get('cache-control')).toBe('private, no-store');
  });

  it('says that a player may jump', async () => {
    expect(await ask(null)).toMatchObject({ status: 200, ranges: 'bytes' });
  });

  it.each([
    ['bytes=0-', '0123456789', 'bytes 0-9/10'],
    ['bytes=2-4', '234', 'bytes 2-4/10'],
    ['bytes=8-99', '89', 'bytes 8-9/10'],
    ['bytes=-3', '789', 'bytes 7-9/10'],
  ])('%s is a part', async (range, text, part) => {
    expect(await ask(range)).toMatchObject({
      status: 206,
      text,
      part,
      length: String(text.length),
    });
  });

  it.each(['bytes=10-', 'bytes=5-2', 'bytes=-0'])('%s is outside', async (range) => {
    expect(await ask(range)).toMatchObject({ status: 416, part: 'bytes */10' });
  });

  it.each(['bytes=-', 'bytes=1-2,4-5', 'pages=1-2'])('%s gives the whole file', async (range) => {
    expect(await ask(range)).toMatchObject({ status: 200, text: '0123456789' });
  });
});

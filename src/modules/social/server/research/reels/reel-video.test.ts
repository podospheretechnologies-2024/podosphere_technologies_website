import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({ UPLOAD_DIRECTORY: '', STORAGE_PROVIDER: 'local' }));
vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => env }));

import { REEL_LIMITS } from '../../../config/research';
import { LocalStorage } from '../../storage/local.storage';
import * as factory from '../../storage/storage.factory';
import { privateRangeResponse } from '../../storage/private-range-response';
import { saveReelVideo } from './reel-video';

/** The smallest file that says it is an MP4 of this many seconds. */
function mp4(seconds: number, brand = 'isom'): Uint8Array<ArrayBuffer> {
  const box = (type: string, content: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(8 + content.length, 0);
    head.write(type, 4, 'latin1');
    return Buffer.concat([head, content]);
  };
  const movie = Buffer.alloc(100);
  movie.writeUInt32BE(1000, 12);
  movie.writeUInt32BE(seconds * 1000, 16);
  return new Uint8Array(
    Buffer.concat([
      box('ftyp', Buffer.from(`${brand}\0\0\0\0isom`, 'latin1')),
      box('mdat', Buffer.alloc(3000, 7)),
      box('moov', box('mvhd', movie)),
    ])
  );
}
const streamOf = (bytes: Uint8Array<ArrayBuffer>) => new Blob([bytes]).stream();

const GB = 1024 ** 3;
let folder: string;
beforeEach(async () => {
  folder = await mkdtemp(path.join(tmpdir(), 'reels-'));
  vi.spyOn(factory, 'getStorage').mockReturnValue(new LocalStorage(folder));
  vi.spyOn(LocalStorage.prototype, 'freeBytes').mockResolvedValue(50 * GB);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(folder, { recursive: true });
});

const files = async () =>
  (await readdir(folder, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name);

describe('saveReelVideo', () => {
  it('keeps a private copy and knows its length', async () => {
    const bytes = mp4(12);
    const saved = await saveReelVideo(streamOf(bytes), bytes.length);
    expect(saved).toMatchObject({ size: bytes.length, seconds: 12 });
    expect(await files()).toHaveLength(1);
    // Not where the public files are.
    await expect(new LocalStorage(folder).open(saved.key)).rejects.toThrow();
  });

  it('keeps nothing of a file that cannot be used, and says why', async () => {
    const cases: [Uint8Array<ArrayBuffer>, number, RegExp][] = [
      [mp4(REEL_LIMITS.seconds + 5), 422, /too long/],
      [mp4(0), 422, /length/],
      [mp4(5, 'qt  '), 415, /MOV/],
      [new TextEncoder().encode('<html>not a video</html>'), 415, /not an MP4/],
      [new Uint8Array(), 415, /not an MP4/],
    ];
    for (const [bytes, status, message] of cases) {
      await expect(saveReelVideo(streamOf(bytes))).rejects.toMatchObject({
        status,
        message: expect.stringMatching(message),
      });
    }
    await expect(saveReelVideo(null)).rejects.toMatchObject({ status: 400 });
    expect(await files()).toEqual([]);
  });

  it('leaves the disk the room that the nightly copy needs', async () => {
    vi.mocked(LocalStorage.prototype.freeBytes).mockResolvedValue(6 * GB);
    await expect(saveReelVideo(streamOf(mp4(5)))).rejects.toMatchObject({ status: 507 });
    expect(await files()).toEqual([]);
  });

  it('stops a file that is larger than it said', async () => {
    const chunk = new Uint8Array(20 * 1024 * 1024);
    let sent = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(sent === 0 ? mp4(5) : chunk);
        sent += 1;
      },
    });
    await expect(saveReelVideo(endless, 1000)).rejects.toMatchObject({ status: 413 });
    expect(sent).toBeLessThan(20);
    expect(await files()).toEqual([]);
    await expect(saveReelVideo(streamOf(mp4(5)), REEL_LIMITS.bytes + 1)).rejects.toMatchObject({
      status: 413,
    });
  });

  it('keeps nothing of an upload that was cut off', async () => {
    let first = true;
    const broken = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (first) controller.enqueue(mp4(5));
        else controller.error(new Error('connection lost'));
        first = false;
      },
    });
    await expect(saveReelVideo(broken)).rejects.toMatchObject({ status: 502 });
    expect(await files()).toEqual([]);
  });
});

describe('privateRangeResponse', () => {
  it('sends the parts a player asks for, and lets nobody keep them', async () => {
    const storage = new LocalStorage(folder);
    const { key } = await storage.savePrivate(new Blob(['0123456789']).stream(), {
      extension: 'mp4',
      mimeType: 'video/mp4',
    });
    const get = (range: string | null) =>
      privateRangeResponse({ key, mimeType: 'video/mp4' }, range);

    const whole = await get(null);
    expect([whole.status, await whole.text()]).toEqual([200, '0123456789']);
    expect(whole.headers.get('cache-control')).toBe('private, no-store');

    // The first thing Safari asks for.
    const probe = await get('bytes=0-1');
    expect([probe.status, await probe.text()]).toEqual([206, '01']);
    expect(probe.headers.get('content-range')).toBe('bytes 0-1/10');
    expect(await (await get('bytes=7-')).text()).toBe('789');
    expect(await (await get('bytes=-2')).text()).toBe('89');
    expect((await get('bytes=20-')).status).toBe(416);
    await expect(
      privateRangeResponse({ key: 'gone.mp4', mimeType: 'video/mp4' }, null)
    ).rejects.toMatchObject({ status: 404 });
  });
});

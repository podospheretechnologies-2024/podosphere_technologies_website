import { openAsBlob } from 'node:fs';
import { mkdtemp, open, rm } from 'node:fs/promises';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { YouTubeProvider } from '../providers/google/google.provider';
import { PinterestProvider } from '../providers/pinterest/pinterest.provider';
import type { PublishMedia } from './social-provider.interface';

/*
 * Over a real connection: `fetch` can read a file from disk piece by piece and still keep all of it.
 * The worker is restarted at 400 MB, so that would stop every upload of a big video halfway.
 */
const SIZE = 160 * 1024 * 1024;
const MOST_IN_MEMORY = SIZE / 2;

let folder: string;
let server: Server;
let received: { bytes: number; headers: IncomingHttpHeaders };
let address: string;
const film: PublishMedia = {
  type: 'video',
  format: 'post',
  mimeType: 'video/mp4',
  alt: null,
  url: 'https://app.test/film.mp4',
  read: () => Promise.reject(new Error('read as a whole')),
  open: () => openAsBlob(path.join(folder, 'film.mp4')),
};

beforeAll(async () => {
  folder = await mkdtemp(path.join(tmpdir(), 'upload-'));
  // An empty file of this size takes no room on the disk.
  const file = await open(path.join(folder, 'film.mp4'), 'w');
  await file.truncate(SIZE);
  await file.close();
  server = createServer((request, response) => {
    received = { bytes: 0, headers: request.headers };
    request.on('data', (chunk: Buffer) => (received.bytes += chunk.length));
    request.on('end', () => response.end(JSON.stringify({ id: 'v1' })));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  address = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
beforeEach(() => {
  received = { bytes: 0, headers: {} };
});
afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rm(folder, { recursive: true, force: true });
});

/** The most file data that was in memory while `work` ran, above what there was before. */
async function memoryOf(work: () => Promise<unknown>): Promise<number> {
  const before = process.memoryUsage().arrayBuffers;
  let most = 0;
  const timer = setInterval(() => {
    most = Math.max(most, process.memoryUsage().arrayBuffers - before);
  }, 5);
  await work().finally(() => clearInterval(timer));
  return most;
}

describe('a big video', () => {
  it('goes to Pinterest from the disk, in a form with an exact size', async () => {
    const provider = new PinterestProvider() as unknown as {
      sendVideo(
        url: string,
        parameters: Record<string, string>,
        media: PublishMedia
      ): Promise<void>;
    };
    const most = await memoryOf(() => provider.sendVideo(address, { key: 'uploads/77' }, film));
    expect(received.headers['transfer-encoding']).toBeUndefined();
    expect(received.headers['content-length']).toBe(String(received.bytes));
    expect(received.bytes).toBeGreaterThan(SIZE);
    expect(most).toBeLessThan(MOST_IN_MEMORY);
  });

  it('goes to YouTube from the disk', async () => {
    const provider = new YouTubeProvider() as unknown as {
      sendVideo(url: string, file: Blob, type: string): Promise<unknown>;
    };
    const file = await film.open!();
    const most = await memoryOf(() => provider.sendVideo(address, file, 'video/mp4'));
    expect(received.headers['content-length']).toBe(String(SIZE));
    expect(received.bytes).toBe(SIZE);
    expect(most).toBeLessThan(MOST_IN_MEMORY);
  });
});

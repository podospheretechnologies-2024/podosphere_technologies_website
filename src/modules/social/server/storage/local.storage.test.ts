import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { LocalStorage } from './local.storage';

let folder: string;
beforeEach(async () => {
  folder = await mkdtemp(path.join(tmpdir(), 'storage-'));
});
afterEach(() => rm(folder, { recursive: true }));

it('opens a saved file without reading it into memory first', async () => {
  const storage = new LocalStorage(folder);
  const { key } = await storage.save(new Blob(['film']).stream(), {
    extension: 'mp4',
    mimeType: 'video/mp4',
  });
  const file = await storage.open(key);
  expect(file.size).toBe(4);
  // More than once, and in parts: an upload can go on where it stopped.
  expect(await file.text()).toBe('film');
  expect(await file.slice(2).text()).toBe('lm');
  await expect(storage.open('../secret')).rejects.toThrow(/Invalid storage key/);
});

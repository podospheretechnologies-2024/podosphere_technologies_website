import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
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

it('opens a private file only as a private one', async () => {
  const storage = new LocalStorage(folder);
  const { key } = await storage.savePrivate(new Blob(['secret film']).stream(), {
    extension: 'mp4',
    mimeType: 'video/mp4',
  });
  const file = await storage.openPrivate(key);
  expect(file.size).toBe(11);
  expect(await file.slice(7, 11).text()).toBe('film');
  await expect(storage.open(key)).rejects.toThrow();
  await expect(storage.open(`.private/${key}`)).rejects.toThrow(/Invalid storage key/);
  await expect(storage.openPrivate('../secret')).rejects.toThrow(/Invalid storage key/);
});

it('lists the files of one private folder and nothing outside of it', async () => {
  const storage = new LocalStorage(folder);
  expect(await storage.listPrivate('reels')).toEqual([]);
  const film = () => new Blob(['film']).stream();
  const type = { extension: 'mp4', mimeType: 'video/mp4' };
  await storage.save(film(), type);
  await storage.savePrivate(film(), type);
  const { key } = await storage.savePrivate(film(), { ...type, folder: 'reels' });
  await writeFile(path.join(folder, 'other.mp4'), 'other');
  await symlink(folder, path.join(folder, '.private/reels/link'));
  const files = await storage.listPrivate('reels');
  expect(files).toEqual([{ key, changedAt: expect.any(Date) }]);
  await storage.removePrivate(files[0].key);
  expect(await storage.listPrivate('reels')).toEqual([]);
});

it('knows the room on the disk, or that it does not know it', async () => {
  expect(await new LocalStorage(folder).freeBytes()).toBeGreaterThan(0);
  expect(await new LocalStorage(path.join(folder, 'not-there')).freeBytes()).toBeNull();
});

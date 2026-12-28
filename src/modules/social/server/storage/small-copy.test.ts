import { mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({ UPLOAD_DIRECTORY: '' }));
vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => env }));

import { NextRequest } from 'next/server';
import { GET } from '@/app/api/social/media/files/[...key]/route';

const picture = (width: number, height: number) =>
  sharp({
    create: { width, height, channels: 4, background: { r: 200, g: 30, b: 60, alpha: 0.5 } },
  });
const get = (name: string, query = '') =>
  GET(new NextRequest(`https://s.example/api/social/media/files/2026/12/${name}${query}`), {
    params: Promise.resolve({ key: ['2026', '12', ...name.split('/')] }),
  });
const read = async (response: Response) => {
  const file = Buffer.from(await response.arrayBuffer());
  const { width, height, format, hasAlpha } = await sharp(file).metadata();
  return { type: response.headers.get('content-type'), width, height, format, hasAlpha };
};

let folder: string;
beforeEach(async () => {
  env.UPLOAD_DIRECTORY = await mkdtemp(path.join(tmpdir(), 'copies-'));
  folder = path.join(env.UPLOAD_DIRECTORY, '2026/12');
  await mkdir(folder, { recursive: true });
});
afterEach(() => rm(env.UPLOAD_DIRECTORY, { recursive: true }));

it('sends a small copy, made once, and keeps a logo see-through', async () => {
  await picture(2000, 1000).png().toFile(`${folder}/logo.png`);
  const answers = await Promise.all([get('logo.png', '?w=360'), get('logo.png', '?w=360')]);
  for (const answer of answers) {
    expect(await read(answer)).toEqual({
      type: 'image/webp',
      width: 360,
      height: 180,
      format: 'webp',
      hasAlpha: true,
    });
  }
  const copies = path.join(env.UPLOAD_DIRECTORY, '.copies/360/2026/12');
  expect(await readdir(copies)).toEqual(['logo.png.webp']);
  expect(await read(await get('logo.png'))).toMatchObject({ type: 'image/png', width: 2000 });
});

it('turns a phone photo the right way and does not blow up a small one', async () => {
  await picture(1500, 1000).jpeg().withMetadata({ orientation: 6 }).toFile(`${folder}/a.jpg`);
  expect(await read(await get('a.jpg', '?w=720'))).toMatchObject({
    type: 'image/jpeg',
    width: 720,
    height: 1080,
  });
  await picture(100, 100).jpeg().toFile(`${folder}/b.jpg`);
  expect(await read(await get('b.jpg', '?w=720'))).toMatchObject({ width: 100 });
});

it('sends the file itself for any other width, a broken picture and other files', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  await picture(1000, 1000).png().toFile(`${folder}/a.png`);
  for (const width of ['361', '0', '-1', '99999', 'x', '']) {
    expect(await read(await get('a.png', `?w=${width}`))).toMatchObject({ width: 1000 });
  }
  await writeFile(`${folder}/broken.jpg`, 'not a picture');
  await writeFile(`${folder}/film.mp4`, 'film');
  expect(await (await get('broken.jpg', '?w=360')).text()).toBe('not a picture');
  expect(await (await get('film.mp4', '?w=360')).text()).toBe('film');
  expect((await get('gone.jpg', '?w=360')).status).toBe(404);
  expect((await get('../../secret.jpg', '?w=360')).status).toBe(404);
});

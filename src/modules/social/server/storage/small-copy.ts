import 'server-only';
import { randomUUID } from 'node:crypto';
import { access, mkdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { resolveLocalFilePath } from './local.storage';

/** Starts with a dot, so its files have no address of their own: see `resolveLocalFilePath`. */
const COPIES_FOLDER = '.copies';

/** What a copy is saved as. A PNG photo is several times smaller as WebP and stays see-through. */
const COPY_TYPES: Record<string, string> = { '.jpg': '.jpg', '.png': '.webp', '.webp': '.webp' };

const running = new Map<string, Promise<string | null>>();

const exists = (file: string) =>
  access(/* turbopackIgnore: true */ file).then(
    () => true,
    () => false
  );

async function makeCopy(source: string, copy: string, width: number): Promise<string | null> {
  if (await exists(copy)) return copy;
  if (!(await exists(source))) return null;
  // Under another name until it is whole, so nobody is sent half a picture.
  const draft = path.join(path.dirname(copy), `${randomUUID()}${path.extname(copy)}`);
  try {
    const picture = sharp(source);
    // Only its first picture would be left of an animation.
    if (((await picture.metadata()).pages ?? 1) > 1) return null;
    await mkdir(path.dirname(copy), { recursive: true });
    await picture
      .rotate()
      .resize({ width, withoutEnlargement: true })
      .jpeg({ quality: 82, mozjpeg: true, force: false })
      .toFile(draft);
    await rename(draft, copy);
    return copy;
  } catch (error) {
    console.warn('[storage] could not make a small copy', error);
    await rm(draft, { force: true }).catch(() => {});
    return null;
  }
}

/**
 * Path of a copy of a stored picture that is at most `width` wide. Made once and then kept, as a
 * stored file never changes. Null when there is none: the caller sends the file itself.
 */
export function smallCopy(directory: string, key: string, width: number): Promise<string | null> {
  const source = resolveLocalFilePath(directory, key);
  const type = source && COPY_TYPES[path.extname(source)];
  if (!type) return Promise.resolve(null);
  // The whole old name stays in the new one: a.png and a.webp are two pictures.
  const copy = path.resolve(directory, COPIES_FOLDER, String(width), `${key}${type}`);
  const known = running.get(copy);
  if (known) return known;
  const work = makeCopy(source, copy, width).finally(() => running.delete(copy));
  running.set(copy, work);
  return work;
}

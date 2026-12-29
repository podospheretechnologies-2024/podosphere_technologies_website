import 'server-only';
import { randomUUID } from 'node:crypto';
import { createWriteStream, openAsBlob } from 'node:fs';
import { mkdir, open, readdir, readFile, rm, stat, statfs } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import type { SaveFileOptions, StorageProvider, StoredFile } from './storage.interface';

export const LOCAL_FILES_ROUTE = '/api/social/media/files';

/**
 * Folder of the private files. `resolveLocalFilePath` refuses every folder that starts with a dot,
 * so the public files route can never reach it, whatever address is asked for.
 */
const PRIVATE_FOLDER = '.private';

const SAFE_SEGMENT = /^[A-Za-z0-9._-]+$/;

// Maps a storage key to an absolute path, refusing anything that could escape
// the upload directory.
export function resolveLocalFilePath(uploadDirectory: string, key: string): string | null {
  const segments = key.split('/');
  if (segments.some((segment) => !SAFE_SEGMENT.test(segment) || segment.startsWith('.'))) {
    return null;
  }

  const root = path.resolve(uploadDirectory);
  const filePath = path.resolve(root, ...segments);
  return filePath.startsWith(root + path.sep) ? filePath : null;
}

export class LocalStorage implements StorageProvider {
  constructor(private readonly uploadDirectory: string) {}

  async save(body: ReadableStream<Uint8Array>, options: SaveFileOptions): Promise<StoredFile> {
    const key = await this.write(this.uploadDirectory, body, options);
    return { key, url: `${LOCAL_FILES_ROUTE}/${key}` };
  }

  async read(key: string): Promise<Buffer> {
    return this.readFrom(this.uploadDirectory, key);
  }

  async readRange(key: string, start: number, length: number): Promise<Buffer> {
    const filePath = resolveLocalFilePath(this.uploadDirectory, key);
    if (!filePath) {
      throw new Error(`Invalid storage key: ${key}`);
    }
    const file = await open(/* turbopackIgnore: true */ filePath, 'r');
    try {
      const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, start);
      return buffer.subarray(0, bytesRead);
    } finally {
      await file.close();
    }
  }

  async open(key: string): Promise<Blob> {
    return this.openFrom(this.uploadDirectory, key);
  }

  async remove(key: string): Promise<void> {
    await this.removeFrom(this.uploadDirectory, key);
  }

  async savePrivate(body: ReadableStream<Uint8Array>, options: SaveFileOptions) {
    return { key: await this.write(this.privateDirectory, body, options) };
  }

  async readPrivate(key: string): Promise<Buffer> {
    return this.readFrom(this.privateDirectory, key);
  }

  async openPrivate(key: string): Promise<Blob> {
    return this.openFrom(this.privateDirectory, key);
  }

  async removePrivate(key: string): Promise<void> {
    await this.removeFrom(this.privateDirectory, key);
  }

  async listPrivate(folder: 'reels'): Promise<{ key: string; changedAt: Date }[]> {
    const root = this.privateDirectory;
    const entries = await readdir(/* turbopackIgnore: true */ path.join(root, folder), {
      recursive: true,
      withFileTypes: true,
    }).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return []; // Nothing was ever saved there.
      throw error;
    });
    const files: { key: string; changedAt: Date }[] = [];
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const filePath = path.join(entry.parentPath, entry.name);
      const key = path.relative(root, filePath).split(path.sep).join('/');
      const found = await stat(/* turbopackIgnore: true */ filePath).catch(() => null);
      if (found && resolveLocalFilePath(root, key)) files.push({ key, changedAt: found.mtime });
    }
    return files;
  }

  async freeBytes(): Promise<number | null> {
    try {
      const { bavail, bsize } = await statfs(/* turbopackIgnore: true */ this.uploadDirectory);
      return bavail * bsize;
    } catch {
      return null;
    }
  }

  private get privateDirectory(): string {
    return path.join(this.uploadDirectory, PRIVATE_FOLDER);
  }

  private async write(
    directory: string,
    body: ReadableStream<Uint8Array>,
    options: SaveFileOptions
  ): Promise<string> {
    const now = new Date();
    const month = `${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
    const folder = options.folder ? `${options.folder}/${month}` : month;
    const key = `${folder}/${randomUUID()}.${options.extension}`;
    const filePath = resolveLocalFilePath(directory, key);
    if (!filePath) {
      throw new Error(`Invalid storage key: ${key}`);
    }

    await mkdir(path.dirname(filePath), { recursive: true });

    try {
      await pipeline(
        Readable.fromWeb(body as NodeReadableStream<Uint8Array>),
        createWriteStream(filePath)
      );
    } catch (error) {
      await rm(filePath, { force: true });
      throw error;
    }

    return key;
  }

  private async readFrom(directory: string, key: string): Promise<Buffer> {
    const filePath = resolveLocalFilePath(directory, key);
    if (!filePath) {
      throw new Error(`Invalid storage key: ${key}`);
    }
    // Uploads are runtime data, not part of the build output.
    return readFile(/* turbopackIgnore: true */ filePath);
  }

  private async openFrom(directory: string, key: string): Promise<Blob> {
    const filePath = resolveLocalFilePath(directory, key);
    if (!filePath) {
      throw new Error(`Invalid storage key: ${key}`);
    }
    return openAsBlob(/* turbopackIgnore: true */ filePath);
  }

  private async removeFrom(directory: string, key: string): Promise<void> {
    const filePath = resolveLocalFilePath(directory, key);
    if (filePath) {
      await rm(filePath, { force: true });
    }
  }
}

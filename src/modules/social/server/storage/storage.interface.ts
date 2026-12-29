import 'server-only';

export interface SaveFileOptions {
  extension: string;
  mimeType: string;
  /** Only for private files. 'reels' is left out of the nightly copy, see scripts/backup-uploads.sh. */
  folder?: 'reels';
}

export interface StoredFile {
  // Identifier used to remove the file later.
  key: string;
  // URL the file is served from (relative for local storage, absolute for cloud storage).
  url: string;
}

export interface StorageProvider {
  save(body: ReadableStream<Uint8Array>, options: SaveFileOptions): Promise<StoredFile>;
  read(key: string): Promise<Buffer>;
  /** A piece of a file, shorter at its end. For big videos of which only a few bytes matter. */
  readRange(key: string, start: number, length: number): Promise<Buffer>;
  /** For big files: the content is only read from disk while the blob is used. */
  open(key: string): Promise<Blob>;
  remove(key: string): Promise<void>;
  /**
   * For files that only a signed-in person of one client may open. They have no URL: the key goes to
   * `readPrivate`, from a route that has checked who asks. `save`d files are open to anyone with the
   * link.
   */
  savePrivate(body: ReadableStream<Uint8Array>, options: SaveFileOptions): Promise<{ key: string }>;
  readPrivate(key: string): Promise<Buffer>;
  /** Like `open`, for a private file: a big video that is sent on or played in parts. */
  openPrivate(key: string): Promise<Blob>;
  removePrivate(key: string): Promise<void>;
  /** Every file in a private folder, also what a stopped upload left there. */
  listPrivate(folder: 'reels'): Promise<{ key: string; changedAt: Date }[]>;
  /** Room left on the disk in bytes; null when that cannot be known. */
  freeBytes(): Promise<number | null>;
}

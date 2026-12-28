import 'server-only';

/** Reads up to `length` bytes of a file from `start`. */
export type ReadRange = (start: number, length: number) => Promise<Buffer>;

interface Box {
  type: string;
  /** First byte after the box header. */
  start: number;
  end: number;
}

/** Real files have a handful; more is not a video we know. */
const MAX_BOXES = 64;

/** Finds one box among its neighbours. Only headers are read, so a big video costs nothing. */
async function findBox(read: ReadRange, type: string, from: number, to: number) {
  let at = from;
  for (let seen = 0; seen < MAX_BOXES && at + 8 <= to; seen += 1) {
    const header = await read(at, 16);
    if (header.length < 8) return null;
    let size = header.readUInt32BE(0);
    let headerSize = 8;
    if (size === 1 && header.length === 16) {
      size = Number(header.readBigUInt64BE(8));
      headerSize = 16;
    } else if (size === 0) {
      size = to - at;
    }
    if (size < headerSize) return null;
    const box: Box = {
      type: header.toString('latin1', 4, 8),
      start: at + headerSize,
      end: Math.min(at + size, to),
    };
    if (box.type === type) return box;
    at += size;
  }
  return null;
}

/**
 * Length of an MP4 in seconds, from its movie header; null when the file does not say. The composer
 * gets it from the browser, but a post can also be sent to the client from where no video is open.
 */
export async function videoSeconds(read: ReadRange, fileSize: number): Promise<number | null> {
  const movie = await findBox(read, 'moov', 0, fileSize);
  const header = movie && (await findBox(read, 'mvhd', movie.start, movie.end));
  if (!header) return null;
  const bytes = await read(header.start, 32);
  const long = bytes[0] === 1;
  if (bytes.length < (long ? 32 : 20)) return null;
  const perSecond = bytes.readUInt32BE(long ? 20 : 12);
  const units = long ? Number(bytes.readBigUInt64BE(24)) : bytes.readUInt32BE(16);
  const unknown = !long && units === 0xffffffff;
  // 0: a fragmented file, whose length is not in this header.
  return perSecond > 0 && units > 0 && !unknown ? units / perSecond : null;
}

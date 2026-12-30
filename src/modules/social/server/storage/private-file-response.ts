import 'server-only';
import { HttpError } from '@/shared/server/http-error';
import { getStorage } from './storage.factory';

/** One range of bytes; null for the whole file, also for a header that we do not understand. */
function readRange(
  header: string | null,
  size: number
): { start: number; end: number } | 'outside' | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? '');
  if (!match || (!match[1] && !match[2])) return null;
  const [first, last] = [match[1], match[2]];
  // "-500" is the last 500 bytes.
  const start = first ? Number(first) : Math.max(0, size - Number(last));
  const end = first && last ? Math.min(Number(last), size - 1) : size - 1;
  return start > end || start >= size ? 'outside' : { start, end };
}

/**
 * A private file for someone whose rights were checked. Shown in the browser, never kept by a proxy
 * or by the browser: the next person at this computer has to sign in as well. With `range`, the
 * request's Range header, a player can jump to a place in a sound or a video.
 */
export async function privateFileResponse(
  file: {
    key: string;
    name: string;
    mimeType: string;
    /** Plain name for browsers that cannot read the real one. */
    plainName: string;
  },
  { range }: { range?: string | null } = {}
): Promise<Response> {
  const content = await getStorage()
    .readPrivate(file.key)
    .catch((error) => {
      console.error('[storage] private file could not be read', error);
      throw new HttpError(404, 'This file could not be found. Ask for it to be uploaded again.');
    });
  // toWellFormed: half an emoji in a file name would make encodeURIComponent throw.
  const name = encodeURIComponent(file.name.toWellFormed()).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`
  );
  const part = range === undefined ? null : readRange(range, content.byteLength);
  if (part === 'outside') {
    return new Response(null, {
      status: 416,
      headers: { 'Content-Range': `bytes */${content.byteLength}` },
    });
  }
  const body = part ? content.subarray(part.start, part.end + 1) : content;
  return new Response(new Uint8Array(body), {
    status: part ? 206 : 200,
    headers: {
      'Content-Type': file.mimeType,
      'Content-Length': String(body.byteLength),
      ...(range === undefined ? {} : { 'Accept-Ranges': 'bytes' }),
      ...(part ? { 'Content-Range': `bytes ${part.start}-${part.end}/${content.byteLength}` } : {}),
      'Content-Disposition': `inline; filename="${file.plainName}"; filename*=UTF-8''${name}`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Robots-Tag': 'noindex',
      'Content-Security-Policy': "frame-ancestors 'self'",
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Referrer-Policy': 'no-referrer',
    },
  });
}

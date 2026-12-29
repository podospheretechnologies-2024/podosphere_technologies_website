import 'server-only';
import { HttpError } from '@/shared/server/http-error';
import { parseRange } from './local-file-response';
import { getStorage } from './storage.factory';

/**
 * A private video for someone whose rights were checked, in the parts the player asks for: Safari on
 * iPhone plays nothing without them. Never kept by a proxy or by the browser.
 */
export async function privateRangeResponse(
  { key, mimeType }: { key: string; mimeType: string },
  rangeHeader: string | null
): Promise<Response> {
  const file = await getStorage()
    .openPrivate(key)
    .catch((error) => {
      console.error('[storage] private file could not be opened', error);
      throw new HttpError(404, 'This file could not be found.');
    });
  const headers = new Headers({
    'Content-Type': mimeType,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex',
    'Content-Disposition': 'inline',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Referrer-Policy': 'no-referrer',
  });
  if (!rangeHeader) {
    headers.set('Content-Length', String(file.size));
    return new Response(file.stream(), { headers });
  }
  const range = parseRange(rangeHeader, file.size);
  if (!range) {
    headers.set('Content-Range', `bytes */${file.size}`);
    return new Response(null, { status: 416, headers });
  }
  headers.set('Content-Range', `bytes ${range.start}-${range.end}/${file.size}`);
  headers.set('Content-Length', String(range.end - range.start + 1));
  return new Response(file.slice(range.start, range.end + 1).stream(), { status: 206, headers });
}

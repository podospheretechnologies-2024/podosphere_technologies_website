import 'server-only';
import { HttpError } from '@/shared/server/http-error';
import { getStorage } from './storage.factory';

/**
 * A private file for someone whose rights were checked. Shown in the browser, never kept by a proxy
 * or by the browser: the next person at this computer has to sign in as well.
 */
export async function privateFileResponse(file: {
  key: string;
  name: string;
  mimeType: string;
  /** Plain name for browsers that cannot read the real one. */
  plainName: string;
}): Promise<Response> {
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
  return new Response(new Uint8Array(content), {
    headers: {
      'Content-Type': file.mimeType,
      'Content-Length': String(content.byteLength),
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

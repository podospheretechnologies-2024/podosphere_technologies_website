import 'server-only';
import type { LookupAddress } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import type { LookupFunction } from 'node:net';
import { pipeline, Readable } from 'node:stream';
import { constants, createBrotliDecompress, createGunzip } from 'node:zlib';

const NO_BODY = new Set([204, 205, 304]);

/** An answer that ends too early gives what came until then, as `fetch` does. */
function unpackerOf(encoding: string | undefined) {
  if (!encoding || encoding === 'identity') return null;
  if (encoding === 'gzip' || encoding === 'x-gzip') {
    const flush = constants.Z_SYNC_FLUSH;
    return createGunzip({ flush, finishFlush: flush });
  }
  if (encoding === 'br') {
    const flush = constants.BROTLI_OPERATION_FLUSH;
    return createBrotliDecompress({ flush, finishFlush: flush });
  }
  throw new Error(`Packed in a way that was not asked for: ${encoding}`);
}

/**
 * One request to exactly the addresses that were checked. `fetch` would look the name up again, and
 * by then it can lead into our own network. The name still goes into the Host header and is what the
 * certificate has to be for. Redirects are not followed.
 */
export function requestAt(
  url: URL,
  addresses: LookupAddress[] | null,
  init: { method: string; headers: Record<string, string>; body?: string; signal: AbortSignal }
): Promise<Response> {
  const pinned: LookupFunction | undefined = addresses
    ? (_name, options, done) =>
        options.all ? done(null, addresses) : done(null, addresses[0].address, addresses[0].family)
    : undefined;
  const headers = new Headers({ accept: '*/*', 'accept-encoding': 'gzip, br', ...init.headers });
  return new Promise((resolve, reject) => {
    const request = (url.protocol === 'https:' ? https : http).request(
      url,
      {
        method: init.method,
        headers: Object.fromEntries(headers),
        signal: init.signal,
        lookup: pinned,
        // No connection of somebody else is used again, it may go to another address.
        agent: false,
      },
      (message) => {
        try {
          // A few sites answer with numbers of their own, which a Response does not take.
          const code = message.statusCode ?? 0;
          const status = code >= 200 && code <= 599 ? code : 502;
          const received = new Headers();
          for (let index = 0; index < message.rawHeaders.length; index += 2) {
            received.append(message.rawHeaders[index], message.rawHeaders[index + 1]);
          }
          if (NO_BODY.has(status) || init.method === 'HEAD') {
            message.resume();
            resolve(new Response(null, { status, headers: received }));
            return;
          }
          const encoding = received.get('content-encoding')?.trim().toLowerCase();
          const unpack = unpackerOf(encoding);
          // An error of one side ends the other; the reader of the body gets to know it there.
          const body = unpack ? pipeline(message, unpack, () => undefined) : message;
          const stream = Readable.toWeb(body) as ReadableStream<Uint8Array>;
          resolve(new Response(stream, { status, headers: received }));
        } catch (error) {
          request.destroy();
          reject(error);
        }
      }
    );
    request.on('error', reject);
    // A server that wants to switch protocols (101) ends the request with no answer and no error.
    request.on('close', () => reject(new Error('Closed without an answer')));
    request.end(init.body);
  });
}

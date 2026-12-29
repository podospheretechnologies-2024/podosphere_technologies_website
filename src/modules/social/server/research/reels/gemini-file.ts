import 'server-only';
import { randomUUID } from 'node:crypto';
import { HttpError } from '@/shared/server/http-error';
import { fetchWithTimeout } from '../../ai/providers/shared';

const HOST = 'googleapis.com';
const BASE_URL = `https://generativelanguage.${HOST}/v1beta`;
const UPLOAD_URL = `https://generativelanguage.${HOST}/upload/v1beta/files`;
const CALL_TIMEOUT_MS = 60 * 1000;
/** 200 MB from a small server. */
const UPLOAD_TIMEOUT_MS = 4 * 60 * 1000;
const POLL_MS = 3_000;
/** Two minutes; a reel is ready in a few seconds. */
const POLLS = 40;

const BUSY = 'Google did not answer in time. Try again in a few minutes.';

interface GeminiFile {
  uri?: string;
  state?: string;
}

async function call(url: string, init: RequestInit, timeoutMs: number, what: string) {
  let response: Response;
  try {
    response = await fetchWithTimeout(url, { ...init, redirect: 'error' }, timeoutMs);
  } catch (error) {
    console.error(`[reels] gemini ${what} failed`, error instanceof Error ? error.message : error);
    throw new HttpError(504, BUSY);
  }
  if (response.ok) return response;
  const text = await response.text().catch(() => '');
  console.error(`[reels] gemini ${what} ${response.status}`, text.slice(0, 300));
  if (response.status === 429) {
    throw new HttpError(429, 'The Gemini key has no quota left right now. Try again later.');
  }
  if (response.status === 401 || response.status === 403 || /api key/i.test(text)) {
    throw new HttpError(422, 'The Gemini key of this client does not work. Check it.');
  }
  throw new HttpError(
    response.status >= 500 ? 502 : 422,
    response.status >= 500 ? BUSY : 'Google did not accept this video. Choose another file.'
  );
}

/** Only an address of Google gets the video and the key. */
function googleUrl(address: string | null): string {
  const url = address && URL.canParse(address) ? new URL(address) : null;
  const isGoogle = url?.hostname === HOST || url?.hostname.endsWith(`.${HOST}`);
  if (!url || url.protocol !== 'https:' || !isGoogle) {
    console.error('[reels] gemini gave no usable upload address');
    throw new HttpError(502, BUSY);
  }
  return url.href;
}

async function readFile(response: Response): Promise<GeminiFile> {
  const body = (await response.json().catch(() => null)) as
    (GeminiFile & { file?: GeminiFile }) | null;
  return body?.file ?? body ?? {};
}

/**
 * Puts a video with Google, gives it to `work` once Google can read it, and deletes it there
 * afterwards, whatever happened. The content is read from disk while it is sent.
 */
export async function withGeminiFile<T>(
  apiKey: string,
  video: Blob,
  mimeType: string,
  work: (uri: string) => Promise<T>
): Promise<T> {
  // Our own name, so that it can be deleted even when the answer to the upload gets lost.
  const name = `files/${randomUUID()}`;
  const key = { 'X-goog-api-key': apiKey };
  const start = await call(
    UPLOAD_URL,
    {
      method: 'POST',
      headers: {
        ...key,
        'Content-Type': 'application/json',
        'X-Goog-Upload-Protocol': 'resumable',
        'X-Goog-Upload-Command': 'start',
        'X-Goog-Upload-Header-Content-Length': String(video.size),
        'X-Goog-Upload-Header-Content-Type': mimeType,
      },
      body: JSON.stringify({ file: { name } }),
    },
    CALL_TIMEOUT_MS,
    'upload start'
  );
  const uploadUrl = googleUrl(start.headers.get('x-goog-upload-url'));
  try {
    let file = await readFile(
      await call(
        uploadUrl,
        {
          method: 'POST',
          headers: { 'X-Goog-Upload-Offset': '0', 'X-Goog-Upload-Command': 'upload, finalize' },
          body: video,
        },
        UPLOAD_TIMEOUT_MS,
        'upload'
      )
    );
    for (let poll = 0; file.state !== 'ACTIVE'; poll += 1) {
      if (file.state === 'FAILED') {
        throw new HttpError(
          422,
          'Google could not read this video. Open it in an editing app, save it as MP4 and choose that file.'
        );
      }
      if (poll === POLLS) throw new HttpError(504, BUSY);
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      file = await readFile(
        await call(`${BASE_URL}/${name}`, { headers: key }, CALL_TIMEOUT_MS, 'file status')
      );
    }
    return await work(googleUrl(file.uri ?? null));
  } finally {
    // Google deletes it by itself after two days when this does not work.
    await call(
      `${BASE_URL}/${name}`,
      { method: 'DELETE', headers: key },
      CALL_TIMEOUT_MS,
      'file delete'
    ).catch(() => undefined);
  }
}

import 'server-only';
import { HttpError } from '@/shared/server/http-error';
import { REEL_LIMITS } from '../../../config/research';
import { UNSUPPORTED_FILE_HELP, unsupportedByContent } from '../../../lib/unsupported-file';
import { detectFileType, FILE_SIGNATURE_LENGTH } from '../../media/detect-file-type';
import { formatMegabytes, readHead } from '../../media/read-upload';
import { videoSeconds } from '../../media/video-length';
import { getStorage } from '../../storage/storage.factory';

export interface SavedVideo {
  key: string;
  size: number;
  seconds: number;
}

/** The nightly backup is packed on the same disk and needs about 4 GB. */
const KEEP_FREE_BYTES = 6 * 1024 * 1024 * 1024;

const tooLarge = () =>
  new HttpError(
    413,
    `This video is too large. The limit is ${formatMegabytes(REEL_LIMITS.bytes)}.`
  );

/** The rest of a stream after its first bytes were looked at; it stops when it gets too big. */
function limited(chunks: Uint8Array[], reader: ReadableStreamDefaultReader<Uint8Array>) {
  let size = 0;
  const count = (chunk: Uint8Array) => {
    size += chunk.byteLength;
    if (size > REEL_LIMITS.bytes) throw tooLarge();
    return chunk;
  };
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(count(chunk));
    },
    async pull(controller) {
      const { done, value } = await reader.read();
      if (done) controller.close();
      else controller.enqueue(count(value));
    },
    cancel: (reason) => reader.cancel(reason),
  });
  return { stream, size: () => size };
}

/** Length in words people can act on, or an error; the copy is not kept then. */
async function measure(key: string, size: number): Promise<number> {
  const file = await getStorage().openPrivate(key);
  const seconds = await videoSeconds(
    async (start, length) => Buffer.from(await file.slice(start, start + length).arrayBuffer()),
    size
  );
  if (!seconds) {
    throw new HttpError(
      422,
      'The length of this video cannot be read. Open it in an editing app, save it as MP4 and choose that file.'
    );
  }
  if (seconds > REEL_LIMITS.seconds + 1) {
    throw new HttpError(
      422,
      `This video is too long. At most ${REEL_LIMITS.seconds / 60} minutes can be taken apart.`
    );
  }
  return seconds;
}

/** Saves a private copy, straight to disk. Nothing stays behind when the video cannot be used. */
export async function saveReelVideo(
  body: ReadableStream<Uint8Array> | null,
  declaredSize?: number
): Promise<SavedVideo> {
  if (!body) throw new HttpError(400, 'Choose a video first.');
  const reader = body.getReader();
  const refuse = async (error: HttpError) => {
    await reader.cancel().catch(() => undefined);
    return error;
  };
  if (declaredSize && declaredSize > REEL_LIMITS.bytes) throw await refuse(tooLarge());
  const head = await readHead(reader, FILE_SIGNATURE_LENGTH);
  const detected = detectFileType(head.bytes);
  if (detected?.mimeType !== 'video/mp4') {
    const isMov = unsupportedByContent(head.bytes) === 'mov';
    throw await refuse(
      new HttpError(
        415,
        isMov ? UNSUPPORTED_FILE_HELP.mov : 'This is not an MP4 video. Choose an MP4 file.'
      )
    );
  }
  const { stream, size } = limited(head.chunks, reader);
  const storage = getStorage();
  const free = await storage.freeBytes();
  if (free !== null && free - (declaredSize ?? REEL_LIMITS.bytes) < KEEP_FREE_BYTES) {
    console.error(`[reels] a video was refused, only ${formatMegabytes(free)} are free`);
    throw await refuse(
      new HttpError(507, 'The server has too little room for a video right now. Tell your admin.')
    );
  }
  let key: string;
  try {
    ({ key } = await storage.savePrivate(stream, { ...detected, folder: 'reels' }));
  } catch (error) {
    if (error instanceof HttpError) throw await refuse(error);
    console.error('[reels] a video could not be saved', error);
    throw await refuse(new HttpError(502, 'The video did not arrive completely. Try again.'));
  }
  try {
    return { key, size: size(), seconds: await measure(key, size()) };
  } catch (error) {
    await storage.removePrivate(key);
    throw error;
  }
}

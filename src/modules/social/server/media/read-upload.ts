import 'server-only';
import { HttpError } from '@/shared/server/http-error';

export function formatMegabytes(bytes: number): string {
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

// Reads just enough of the stream to sniff the file type, keeping the chunks
// so they can be replayed into storage.
export async function readHead(reader: ReadableStreamDefaultReader<Uint8Array>, length: number) {
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (total < length) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    chunks.push(value);
    total += value.byteLength;
  }

  const bytes = new Uint8Array(Math.min(total, length));
  let offset = 0;
  for (const chunk of chunks) {
    if (offset >= bytes.length) {
      break;
    }
    const slice = chunk.subarray(0, bytes.length - offset);
    bytes.set(slice, offset);
    offset += slice.byteLength;
  }

  return { bytes, chunks };
}

export async function readStreamToBuffer(
  headChunks: Uint8Array[],
  reader: ReadableStreamDefaultReader<Uint8Array>,
  maxSize: number
): Promise<Buffer> {
  const parts: Buffer[] = headChunks.map((chunk) => Buffer.from(chunk));
  let size = parts.reduce((sum, part) => sum + part.byteLength, 0);

  while (true) {
    if (size > maxSize) {
      await reader.cancel();
      throw new HttpError(413, `File is too large. The limit is ${formatMegabytes(maxSize)}.`);
    }
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    parts.push(Buffer.from(value));
  }

  return Buffer.concat(parts);
}

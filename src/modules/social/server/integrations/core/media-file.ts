import 'server-only';
import type { PublishMedia } from './social-provider.interface';

/** Read from disk while it is sent where the storage can do that, so a big video is not in memory. */
export async function openFile(media: PublishMedia): Promise<Blob> {
  if (media.open) return media.open();
  const buffer = await media.read();
  return new Blob([new Uint8Array(buffer)], { type: media.mimeType });
}

/**
 * For the request that sends a big file. Node's `fetch` keeps a copy of everything it sent, in case
 * it has to send it again to another address or with a login. With both of these set it never has to,
 * so the file only passes through. A redirect then counts as no answer.
 */
export const STREAMED_UPLOAD = { redirect: 'error', window: null } as const satisfies RequestInit;

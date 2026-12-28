import 'server-only';
import { HttpError } from '@/shared/server/http-error';
import { DOCUMENT_MAX_SIZE } from '../../config/client-documents';
import { isPdf, type ChatUpload } from '../client-chat/chat-file.service';
import { FILE_SIGNATURE_LENGTH } from '../media/detect-file-type';
import { bufferToReadableStream } from '../media/platform-resize';
import { formatMegabytes, readHead, readStreamToBuffer } from '../media/read-upload';
import { getStorage } from '../storage/storage.factory';

export interface StoredDocumentFile {
  fileKey: string;
  fileName: string;
  size: number;
}

/** Checks that it really is a PDF and stores it where the public files route cannot reach it. */
export async function storeDocumentFile(input: ChatUpload): Promise<StoredDocumentFile> {
  if (!input.body) throw new HttpError(400, 'No file was uploaded');
  const reader = input.body.getReader();
  const head = await readHead(reader, FILE_SIGNATURE_LENGTH);
  if (!isPdf(head.bytes)) {
    await reader.cancel();
    throw new HttpError(415, 'Only PDF files can be added here.');
  }
  if (input.declaredSize && input.declaredSize > DOCUMENT_MAX_SIZE) {
    await reader.cancel();
    throw new HttpError(
      413,
      `File is too large. The limit is ${formatMegabytes(DOCUMENT_MAX_SIZE)}.`
    );
  }
  const buffer = await readStreamToBuffer(head.chunks, reader, DOCUMENT_MAX_SIZE);
  const { key } = await getStorage().savePrivate(bufferToReadableStream(buffer), {
    extension: 'pdf',
    mimeType: 'application/pdf',
  });
  return { fileKey: key, fileName: input.fileName, size: buffer.byteLength };
}

/**
 * The PDF for someone whose rights were checked. Shown in the browser, never kept by a proxy or by
 * the browser: the next person at this computer has to sign in as well.
 */
export async function documentFileResponse(file: {
  fileKey: string;
  fileName: string;
}): Promise<Response> {
  const content = await getStorage()
    .readPrivate(file.fileKey)
    .catch((error) => {
      console.error('[documents] stored file could not be read', error);
      throw new HttpError(404, 'This file could not be found. Ask for it to be uploaded again.');
    });
  // toWellFormed: half an emoji in a file name would make encodeURIComponent throw.
  const name = encodeURIComponent(file.fileName.toWellFormed()).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`
  );
  return new Response(new Uint8Array(content), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Length': String(content.byteLength),
      'Content-Disposition': `inline; filename="document.pdf"; filename*=UTF-8''${name}`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Robots-Tag': 'noindex',
      'Content-Security-Policy': "frame-ancestors 'self'",
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Referrer-Policy': 'no-referrer',
    },
  });
}

import 'server-only';
import type { NextRequest } from 'next/server';
import { HttpError } from '@/shared/server/http-error';
import { uploadFileNameSchema } from '../media/media.schema';
import type { ChatUpload } from './chat-file.service';

/** The raw file is the request body and its name is in `x-file-name`, like the media upload. */
export function readChatUpload(request: NextRequest): ChatUpload {
  let fileName: string;
  try {
    fileName = decodeURIComponent(request.headers.get('x-file-name') ?? '');
  } catch {
    throw new HttpError(400, 'File name is not valid');
  }
  return {
    fileName: uploadFileNameSchema.parse(fileName),
    body: request.body,
    declaredSize: Number(request.headers.get('content-length')) || undefined,
  };
}

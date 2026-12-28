import 'server-only';
import { SignJWT, jwtVerify } from 'jose';
import { z } from 'zod';
import type { Prisma } from '@/generated/prisma/client';
import { getServerEnv } from '@/shared/lib/env';
import { HttpError } from '@/shared/server/http-error';
import { CHAT_FILE_MAX_SIZE, CHAT_FILE_TYPES, type ChatFileType } from '../../config/client-chat';
import { isSafeFileUrl } from '../../lib/safe-url';
import type { ChatFile, UploadedChatFile } from '../../types/client-chat';
import { detectFileType, FILE_SIGNATURE_LENGTH } from '../media/detect-file-type';
import { bufferToReadableStream } from '../media/platform-resize';
import { formatMegabytes, readHead, readStreamToBuffer } from '../media/read-upload';
import { privateFileResponse } from '../storage/private-file-response';
import { getStorage } from '../storage/storage.factory';
import type { ChatTenant } from './client-chat.service';

const ISSUER = 'podo-social';
const AUDIENCE = 'podo-social:chat-file';

export interface ChatUpload {
  fileName: string;
  body: ReadableStream<Uint8Array> | null;
  declaredSize?: number;
}

/** What a message keeps of its file. The key opens nothing without the checks of a chat route. */
const storedSchema = z.object({
  key: z.string().min(1),
  name: z.string().min(1),
  mimeType: z.enum(CHAT_FILE_TYPES),
  size: z.number().int().nonnegative(),
});

type StoredChatFile = z.infer<typeof storedSchema>;

/** Files sent before chat files became private: they still have a public address. */
const publicSchema = storedSchema
  .omit({ key: true })
  .extend({ url: z.string().refine(isSafeFileUrl) });

/**
 * The files of one message as the screens show them. `route` is the address of the chat, so every
 * reader gets a link that checks their own rights.
 */
export function messageFiles(
  message: { id: string; media: Prisma.JsonValue },
  route: string
): ChatFile[] {
  if (!Array.isArray(message.media)) return [];
  return message.media.flatMap((value, index) => {
    const stored = storedSchema.safeParse(value).data;
    if (stored) {
      const { name, mimeType, size } = stored;
      return [{ url: `${route}/files/${message.id}/${index}`, name, mimeType, size }];
    }
    return publicSchema.safeParse(value).data ?? [];
  });
}

export const hasFiles = (media: Prisma.JsonValue) => Array.isArray(media) && media.length > 0;

/** One file of a message. Callers checked that this person may read the message. */
export async function chatFileResponse(
  message: { media: Prisma.JsonValue } | null,
  index: string
): Promise<Response> {
  const media = message && Array.isArray(message.media) ? message.media : [];
  const file = /^\d$/.test(index) ? storedSchema.safeParse(media[Number(index)]).data : undefined;
  if (!file) throw new HttpError(404, 'File not found');
  return privateFileResponse({ ...file, plainName: `file.${file.key.split('.').at(-1)}` });
}

function secret(): Uint8Array {
  return new TextEncoder().encode(getServerEnv().SESSION_SECRET);
}

export function isPdf(bytes: Uint8Array): boolean {
  return String.fromCharCode(...bytes.subarray(0, 5)) === '%PDF-';
}

/** Real type from the first bytes; the browser's file name and type are never trusted. */
function detectChatFile(bytes: Uint8Array): { mimeType: ChatFileType; extension: string } | null {
  if (isPdf(bytes)) {
    return { mimeType: 'application/pdf', extension: 'pdf' };
  }
  const detected = detectFileType(bytes);
  const mimeType = CHAT_FILE_TYPES.find((type) => type === detected?.mimeType);
  return detected && mimeType ? { mimeType, extension: detected.extension } : null;
}

/**
 * Chat files use the media library's type check, size limit and storage, but get no library row:
 * a chat photo must not turn up as post media, and must not cost an AI image check. They go to the
 * private folder: only the people of the chat can open them.
 * The signed token ties the stored file to one client until the message is sent.
 */
export const chatFileService = {
  async upload(tenant: ChatTenant, input: ChatUpload): Promise<UploadedChatFile> {
    if (!input.body) throw new HttpError(400, 'No file was uploaded');
    const reader = input.body.getReader();
    const head = await readHead(reader, FILE_SIGNATURE_LENGTH);
    const detected = detectChatFile(head.bytes);
    if (!detected) {
      await reader.cancel();
      throw new HttpError(415, 'Attach a JPEG, PNG, GIF, WebP or AVIF image, or a PDF.');
    }
    if (input.declaredSize && input.declaredSize > CHAT_FILE_MAX_SIZE) {
      await reader.cancel();
      throw new HttpError(
        413,
        `File is too large. The limit is ${formatMegabytes(CHAT_FILE_MAX_SIZE)}.`
      );
    }

    const buffer = await readStreamToBuffer(head.chunks, reader, CHAT_FILE_MAX_SIZE);
    const { key } = await getStorage().savePrivate(bufferToReadableStream(buffer), detected);
    const file = {
      name: input.fileName,
      mimeType: detected.mimeType,
      size: buffer.byteLength,
    };
    const token = await new SignJWT({
      file: { ...file, key },
      org: tenant.organizationId,
      cust: tenant.customerId,
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuedAt()
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setExpirationTime('24h')
      .sign(secret());
    return { token, file };
  },

  /** Files behind the tokens of one message. A token of another client is refused. */
  async resolve(tenant: ChatTenant, tokens: string[]): Promise<StoredChatFile[]> {
    return Promise.all(
      tokens.map(async (token) => {
        const payload = await jwtVerify(token, secret(), { issuer: ISSUER, audience: AUDIENCE })
          .then((result) => result.payload)
          .catch(() => null);
        const file = storedSchema.safeParse(payload?.file);
        if (
          !file.success ||
          payload?.org !== tenant.organizationId ||
          payload?.cust !== tenant.customerId
        ) {
          throw new HttpError(400, 'An attached file can no longer be used. Attach it again.');
        }
        return file.data;
      })
    );
  },
};

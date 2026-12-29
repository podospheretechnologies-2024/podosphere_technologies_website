import 'server-only';
import { jwtVerify, SignJWT } from 'jose';
import sharp from 'sharp';
import { z } from 'zod';
import { getServerEnv } from '@/shared/lib/env';
import { HttpError } from '@/shared/server/http-error';
import {
  INBOX_FILE_MAX,
  INBOX_IMAGE_SEND_MAX,
  INBOX_MEDIA_TYPES,
  type InboxMediaType,
} from '../../config/inbox';
import { UNSUPPORTED_FILE_HELP, unsupportedByContent } from '../../lib/unsupported-file';
import type { InboxMediaItem, InboxUploadedFile } from '../../types/inbox';
import { isPdf, type ChatUpload } from '../client-chat/chat-file.service';
import { detectFileType, FILE_SIGNATURE_LENGTH } from '../media/detect-file-type';
import { bufferToReadableStream } from '../media/platform-resize';
import { formatMegabytes, readHead, readStreamToBuffer } from '../media/read-upload';
import { getStorage } from '../storage/storage.factory';

const ISSUER = 'podo-social';
const AUDIENCE = 'podo-social:inbox-file';
const LOCAL_HOSTS = /^(localhost|127\.|0\.0\.0\.0|\[::1\])/;
/** Longest side of a picture that had to be converted. */
const CONVERTED_MAX_PX = 4096;
const TYPE_HELP = 'Attach a photo (JPG, PNG, GIF, WebP), an MP4 video or a PDF.';

/** The chat a file is for. */
export interface FileThread {
  id: string;
  organizationId: string;
  platform: string;
}

/** A stored file with the address Meta fetches it from. */
export interface OutgoingFile extends InboxMediaItem {
  publicUrl: string;
}

interface ReadyFile {
  type: InboxMediaType;
  mimeType: string;
  extension: string;
  buffer: Buffer;
  note: string | null;
}

const tokenSchema = z.object({
  type: z.enum(INBOX_MEDIA_TYPES),
  url: z.string().min(1),
  name: z.string().nullable(),
});

const secret = () => new TextEncoder().encode(getServerEnv().SESSION_SECRET);

/** Meta takes JPEG and PNG up to 8 MB. Everything else becomes a JPEG. */
async function readyImage(platform: string, buffer: Buffer, mimeType: string): Promise<ReadyFile> {
  const small = buffer.byteLength <= INBOX_IMAGE_SEND_MAX;
  const asIs = { type: 'image' as const, mimeType, buffer, note: null };
  if (small && mimeType === 'image/jpeg') return { ...asIs, extension: 'jpg' };
  if (small && mimeType === 'image/png') return { ...asIs, extension: 'png' };
  // Messenger lists GIFs. For Instagram Meta's pages do not agree, so there it goes as a picture.
  if (small && mimeType === 'image/gif' && platform === 'facebook') {
    return { ...asIs, extension: 'gif' };
  }
  let converted: Buffer;
  try {
    converted = await sharp(buffer)
      .rotate()
      .resize({
        width: CONVERTED_MAX_PX,
        height: CONVERTED_MAX_PX,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 88, mozjpeg: true })
      .toBuffer();
  } catch {
    throw new HttpError(415, 'This picture could not be opened. Save it as JPG and attach that.');
  }
  if (converted.byteLength > INBOX_IMAGE_SEND_MAX) {
    throw new HttpError(
      413,
      `This picture is too large. Meta takes up to ${formatMegabytes(INBOX_IMAGE_SEND_MAX)}.`
    );
  }
  return {
    type: 'image',
    mimeType: 'image/jpeg',
    extension: 'jpg',
    buffer: converted,
    note: mimeType === 'image/gif' ? 'This GIF goes out as a still picture.' : null,
  };
}

/**
 * Files for a reply. They are stored like post media, at an address nobody can guess, because Meta
 * fetches them from there. No media library row: a chat photo is not post media. The signed token
 * ties a file to one chat, so it cannot go out in another client's.
 */
export const inboxFileService = {
  async upload(thread: FileThread, input: ChatUpload): Promise<InboxUploadedFile> {
    if (!input.body) throw new HttpError(400, 'No file was uploaded');
    const reader = input.body.getReader();
    const head = await readHead(reader, FILE_SIGNATURE_LENGTH);
    const pdf = isPdf(head.bytes);
    const detected = pdf ? null : detectFileType(head.bytes);
    // The converter cannot read BMP.
    if (!pdf && (!detected || detected.mimeType === 'image/bmp')) {
      await reader.cancel();
      const known = unsupportedByContent(head.bytes);
      throw new HttpError(415, known ? UNSUPPORTED_FILE_HELP[known] : TYPE_HELP);
    }
    if (input.declaredSize && input.declaredSize > INBOX_FILE_MAX) {
      await reader.cancel();
      throw new HttpError(
        413,
        `File is too large. The limit is ${formatMegabytes(INBOX_FILE_MAX)}.`
      );
    }
    const buffer = await readStreamToBuffer(head.chunks, reader, INBOX_FILE_MAX);

    let ready: ReadyFile;
    if (!detected) {
      const mimeType = 'application/pdf';
      ready = { type: 'file', mimeType, extension: 'pdf', buffer, note: null };
    } else if (detected.mimeType.startsWith('video/')) {
      ready = { ...detected, type: 'video', buffer, note: null };
    } else {
      ready = await readyImage(thread.platform, buffer, detected.mimeType);
    }

    const stored = await getStorage().save(bufferToReadableStream(ready.buffer), ready);
    const file: InboxMediaItem = { type: ready.type, url: stored.url, name: input.fileName };
    const token = await new SignJWT({ file, org: thread.organizationId, thread: thread.id })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuedAt()
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setExpirationTime('24h')
      .sign(secret());
    return { token, file, note: ready.note };
  },

  /** The files behind the tokens of one reply. A token of another chat is refused. */
  async resolve(thread: Omit<FileThread, 'platform'>, tokens: string[]): Promise<OutgoingFile[]> {
    if (tokens.length === 0) return [];
    const base = getServerEnv().APP_URL;
    if (LOCAL_HOSTS.test(new URL(base).hostname)) {
      throw new HttpError(
        400,
        'Meta fetches files from a public address and cannot reach this computer. Set APP_URL to a public address.'
      );
    }
    return Promise.all(
      tokens.map(async (token) => {
        const payload = await jwtVerify(token, secret(), { issuer: ISSUER, audience: AUDIENCE })
          .then((result) => result.payload)
          .catch(() => null);
        const file = tokenSchema.safeParse(payload?.file);
        if (
          !file.success ||
          payload?.org !== thread.organizationId ||
          payload?.thread !== thread.id
        ) {
          throw new HttpError(400, 'An attached file can no longer be used. Attach it again.');
        }
        return { ...file.data, publicUrl: new URL(file.data.url, base).toString() };
      })
    );
  },
};

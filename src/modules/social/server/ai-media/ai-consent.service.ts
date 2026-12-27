import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import { logAudit } from '@/shared/server/audit.service';
import { HttpError } from '@/shared/server/http-error';
import { AI_CONSENT_MAX_BYTES } from '../../config/ai-media';
import { bufferToReadableStream } from '../media/platform-resize';
import { readHead, readStreamToBuffer } from '../media/read-upload';
import { getStorage } from '../storage/storage.factory';
import type { ConsentDetails } from './ai-media.schema';
import { privateFile, type AiMediaClient } from './ai-media.service';

const SIGNATURE_BYTES = 12;

/** Recording formats of phones and browsers, told apart by their first bytes. */
export function detectRecording(bytes: Uint8Array): { extension: string; mimeType: string } | null {
  const text = String.fromCharCode(...bytes.subarray(0, SIGNATURE_BYTES));
  if (text.startsWith('RIFF') && text.slice(8, 12) === 'WAVE') {
    return { extension: 'wav', mimeType: 'audio/wav' };
  }
  if (text.slice(4, 8) === 'ftyp') {
    return text.startsWith('M4A', 8)
      ? { extension: 'm4a', mimeType: 'audio/mp4' }
      : { extension: 'mp4', mimeType: 'video/mp4' };
  }
  if (text.startsWith('OggS')) return { extension: 'ogg', mimeType: 'audio/ogg' };
  if (text.startsWith('ID3') || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)) {
    return { extension: 'mp3', mimeType: 'audio/mpeg' };
  }
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return { extension: 'webm', mimeType: 'video/webm' };
  }
  return null;
}

async function findConsent({ scope, customerId }: AiMediaClient, id: string) {
  const consent = await prisma.socialAiConsent.findFirst({
    where: { id, organizationId: scope.organizationId, customerId },
  });
  if (!consent) throw new HttpError(404, 'Not found');
  return consent;
}

export const aiConsentService = {
  async add(
    { scope, customerId }: AiMediaClient,
    userId: string,
    { personName, purpose }: ConsentDetails,
    body: ReadableStream<Uint8Array> | null
  ): Promise<void> {
    if (!body) throw new HttpError(400, 'Add the recording');
    const reader = body.getReader();
    const head = await readHead(reader, SIGNATURE_BYTES);
    const type = detectRecording(head.bytes);
    if (!type) {
      await reader.cancel();
      throw new HttpError(415, 'Add a video or voice recording (MP4, WebM, M4A, MP3, WAV or OGG).');
    }
    const recording = await readStreamToBuffer(head.chunks, reader, AI_CONSENT_MAX_BYTES);
    const stored = await getStorage().save(bufferToReadableStream(recording), type);
    const consent = await prisma.socialAiConsent.create({
      data: {
        organizationId: scope.organizationId,
        customerId,
        personName,
        purpose,
        recordingKey: stored.key,
        createdById: userId,
      },
    });
    await logAudit({
      action: 'ai_consent.added',
      targetType: 'SocialAiConsent',
      targetId: consent.id,
    });
  },

  async recording(client: AiMediaClient, id: string, range: string | null): Promise<Response> {
    return privateFile((await findConsent(client, id)).recordingKey, range);
  },

  /** Approving is for an admin (checked in the route). A withdrawn consent stays withdrawn. */
  async change(
    client: AiMediaClient,
    userId: string,
    id: string,
    action: 'approve' | 'withdraw'
  ): Promise<void> {
    const consent = await findConsent(client, id);
    const { count } = await prisma.socialAiConsent.updateMany({
      where: {
        id: consent.id,
        status: action === 'approve' ? 'WAITING' : { in: ['WAITING', 'APPROVED'] },
      },
      data: {
        status: action === 'approve' ? 'APPROVED' : 'WITHDRAWN',
        reviewedById: userId,
        reviewedAt: new Date(),
      },
    });
    if (count === 0) {
      throw new HttpError(409, 'This consent was already changed. Reload the page.');
    }
    await logAudit({
      action: action === 'approve' ? 'ai_consent.approved' : 'ai_consent.withdrawn',
      targetType: 'SocialAiConsent',
      targetId: consent.id,
    });
  },
};

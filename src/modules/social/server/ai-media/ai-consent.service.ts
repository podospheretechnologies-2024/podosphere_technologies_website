import 'server-only';
import { randomInt } from 'node:crypto';
import { prisma } from '@/shared/lib/prisma';
import { logAudit } from '@/shared/server/audit.service';
import { HttpError } from '@/shared/server/http-error';
import {
  AI_CONSENT_MAX_BYTES,
  AI_VOICE_RECORD_WITHIN_MS,
  COPIED_VOICE_MODEL,
  voiceConsentSentence,
} from '../../config/ai-media';
import { formatMegabytes, readHead } from '../media/read-upload';
import { getStorage } from '../storage/storage.factory';
import type { AiMediaJobItem, VoiceToRecord } from '../../types/ai-media';
import type { ConsentDetails, NewVoiceBody } from './ai-media.schema';
import { deleteVoice } from './delete-voice';
import { wavSeconds } from './providers/wav';
import { privateFile, toJobItem, type AiMediaClient } from './ai-media.service';

const SIGNATURE_BYTES = 12;

/** Recording formats of phones and browsers, told apart by their first bytes. */
export function detectRecording(bytes: Uint8Array): { extension: string; mimeType: string } | null {
  const text = String.fromCharCode(...bytes.subarray(0, SIGNATURE_BYTES));
  if (text.startsWith('RIFF') && text.slice(8, 12) === 'WAVE') {
    return { extension: 'wav', mimeType: 'audio/wav' };
  }
  if (text.slice(4, 8) === 'ftyp') {
    // Also `qt  `: the .mov of an iPhone, which browsers play as MP4.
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

/** Plays the read chunks again, then the rest, and breaks off above the size limit. */
function limitedStream(
  chunks: Uint8Array[],
  reader: ReadableStreamDefaultReader<Uint8Array>
): ReadableStream<Uint8Array> {
  let size = 0;
  return new ReadableStream({
    async pull(controller) {
      const chunk = chunks.shift() ?? (await reader.read()).value;
      if (!chunk) return controller.close();
      size += chunk.byteLength;
      if (size > AI_CONSENT_MAX_BYTES) {
        await reader.cancel();
        return controller.error(
          new HttpError(
            413,
            `File is too large. The limit is ${formatMegabytes(AI_CONSENT_MAX_BYTES)}.`
          )
        );
      }
      controller.enqueue(chunk);
    },
    cancel: (reason) => reader.cancel(reason),
  });
}

/** Off until an admin gives the client a monthly limit, like the paid voices, though it is free. */
async function requireSwitchedOn({ scope, customerId }: AiMediaClient): Promise<{ name: string }> {
  const customer = await prisma.socialCustomer.findFirst({
    where: { id: customerId, organizationId: scope.organizationId, deletedAt: null },
    select: { name: true, aiMediaMonthlyLimitUsd: true },
  });
  if (!customer) throw new HttpError(404, 'Not found');
  if (customer.aiMediaMonthlyLimitUsd.toNumber() <= 0) {
    throw new HttpError(
      403,
      'AI voice and video are off for this client. An admin sets a monthly limit first.'
    );
  }
  return customer;
}

async function findConsent({ scope, customerId }: AiMediaClient, id: string) {
  const consent = await prisma.socialAiConsent.findFirst({
    where: { id, organizationId: scope.organizationId, customerId },
  });
  if (!consent) throw new HttpError(404, 'Not found');
  return consent;
}

/** Straight to the disk: a few recordings at once would fill the memory of the web server. */
async function storeRecording(body: ReadableStream<Uint8Array> | null): Promise<string> {
  if (!body) throw new HttpError(400, 'Add the recording');
  const reader = body.getReader();
  const head = await readHead(reader, SIGNATURE_BYTES);
  const type = detectRecording(head.bytes);
  if (!type) {
    await reader.cancel();
    throw new HttpError(415, 'Add a video or voice recording (MP4, WebM, M4A, MP3, WAV or OGG).');
  }
  return (await getStorage().save(limitedStream(head.chunks, reader), type)).key;
}

export const aiConsentService = {
  async add(
    { scope, customerId }: AiMediaClient,
    userId: string,
    { personName, purpose }: ConsentDetails,
    body: ReadableStream<Uint8Array> | null
  ): Promise<void> {
    const recordingKey = await storeRecording(body);
    const consent = await prisma.socialAiConsent
      .create({
        data: {
          organizationId: scope.organizationId,
          customerId,
          personName,
          purpose,
          recordingKey,
          createdById: userId,
        },
      })
      .catch(async (error: unknown) => {
        await getStorage().remove(recordingKey);
        throw error;
      });
    await logAudit({
      action: 'ai_consent.added',
      targetType: 'SocialAiConsent',
      targetId: consent.id,
    });
  },

  async recording(client: AiMediaClient, id: string, range: string | null): Promise<Response> {
    const { recordingKey } = await findConsent(client, id);
    if (!recordingKey) throw new HttpError(404, 'This recording was deleted.');
    return privateFile(recordingKey, range);
  },

  /** First step of a copied voice: the sentence its owner reads out, with a new code in it. */
  async startVoice(
    client: AiMediaClient,
    userId: string,
    { personName, purpose }: NewVoiceBody
  ): Promise<VoiceToRecord> {
    const { scope, customerId } = client;
    const customer = await requireSwitchedOn(client);
    // Codes that were never used leave no name behind.
    await prisma.socialAiConsent.deleteMany({
      where: {
        customerId,
        kind: 'VOICE',
        recordingKey: null,
        status: 'WAITING',
        createdAt: { lt: new Date(Date.now() - AI_VOICE_RECORD_WITHIN_MS) },
      },
    });
    const code = String(randomInt(10_000)).padStart(4, '0');
    const consent = await prisma.socialAiConsent.create({
      data: {
        kind: 'VOICE',
        organizationId: scope.organizationId,
        customerId,
        personName,
        purpose,
        spokenCode: code,
        createdById: userId,
      },
    });
    return {
      id: consent.id,
      sentence: voiceConsentSentence({
        personName,
        purpose,
        code,
        clientName: customer.name,
        date: new Date().toLocaleDateString('en-IN', {
          day: 'numeric',
          month: 'long',
          year: 'numeric',
          timeZone: 'Asia/Kolkata',
        }),
      }),
    };
  },

  /** Second step: the recording made in the app. Once, and soon after the code was shown. */
  async recordVoice(
    client: AiMediaClient,
    id: string,
    body: ReadableStream<Uint8Array> | null
  ): Promise<void> {
    await requireSwitchedOn(client);
    const consent = await findConsent(client, id);
    if (
      consent.kind !== 'VOICE' ||
      consent.recordingKey !== null ||
      consent.status !== 'WAITING' ||
      Date.now() - consent.createdAt.getTime() > AI_VOICE_RECORD_WITHIN_MS
    ) {
      throw new HttpError(409, 'This code is used or too old. Start again with a new one.');
    }
    const recordingKey = await storeRecording(body);
    const { count } = await prisma.socialAiConsent.updateMany({
      where: { id: consent.id, recordingKey: null, status: 'WAITING' },
      data: { recordingKey },
    });
    if (count === 0) {
      await getStorage().remove(recordingKey);
      throw new HttpError(409, 'This code is used or too old. Start again with a new one.');
    }
    await logAudit({
      action: 'ai_voice.recorded',
      targetType: 'SocialAiConsent',
      targetId: consent.id,
    });
  },

  /**
   * Speech in a copied voice. The page makes it on the user's own computer, so it costs nothing;
   * here it is kept like every other AI voice, tied to the consent of its owner.
   */
  async saveSpeech(
    client: AiMediaClient,
    userId: string,
    id: string,
    script: string,
    wav: Buffer
  ): Promise<AiMediaJobItem> {
    await requireSwitchedOn(client);
    const consent = await findConsent(client, id);
    if (consent.kind !== 'VOICE' || consent.status !== 'APPROVED') {
      throw new HttpError(403, 'This person’s consent is not approved.');
    }
    const seconds = wavSeconds(wav);
    if (seconds === null) throw new HttpError(415, 'The voice is not a WAV file.');
    const { key } = await getStorage().save(new Blob([new Uint8Array(wav)]).stream(), {
      extension: 'wav',
      mimeType: 'audio/wav',
    });
    const job = await prisma.socialAiMediaJob
      .create({
        data: {
          organizationId: client.scope.organizationId,
          customerId: client.customerId,
          kind: 'VOICE',
          status: 'READY',
          provider: 'browser',
          model: COPIED_VOICE_MODEL,
          prompt: script,
          options: { voiceId: consent.id, style: 'copied' },
          consentId: consent.id,
          costUsd: 0,
          fileKey: key,
          seconds: Math.round(seconds * 100) / 100,
          createdById: userId,
        },
      })
      .catch(async (error: unknown) => {
        await getStorage().remove(key);
        throw error;
      });
    // Taken back while this was being saved: then it goes too.
    if ((await findConsent(client, id)).status !== 'APPROVED') {
      await deleteVoice(consent.id);
      throw new HttpError(403, 'This person took their consent back.');
    }
    await logAudit({
      action: 'ai_voice.used',
      targetType: 'SocialAiConsent',
      targetId: consent.id,
      metadata: { jobId: job.id },
    });
    return toJobItem(job);
  },

  /**
   * Approving is for an admin (checked in the route). A withdrawn consent stays withdrawn, and a
   * withdrawn voice is deleted: the recording and everything that was spoken with it.
   */
  async change(
    client: AiMediaClient,
    userId: string,
    id: string,
    action: 'approve' | 'withdraw'
  ): Promise<void> {
    const consent = await findConsent(client, id);
    if (action === 'approve' && !consent.recordingKey) {
      throw new HttpError(409, 'There is no recording to approve yet.');
    }
    // Taking a yes back works always, also where this is switched off.
    if (action === 'approve' && consent.kind === 'VOICE') await requireSwitchedOn(client);
    const voiceLeft = consent.kind === 'VOICE' && consent.recordingKey !== null;
    const { count } = await prisma.socialAiConsent.updateMany({
      where: {
        id: consent.id,
        // A voice whose files could not all be deleted can be withdrawn again.
        status:
          action === 'approve'
            ? 'WAITING'
            : { in: ['WAITING', 'APPROVED', ...(voiceLeft ? (['WITHDRAWN'] as const) : [])] },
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
    if (action === 'withdraw' && consent.kind === 'VOICE') await deleteVoice(consent.id);
    await logAudit({
      action: action === 'approve' ? 'ai_consent.approved' : 'ai_consent.withdrawn',
      targetType: 'SocialAiConsent',
      targetId: consent.id,
    });
  },
};

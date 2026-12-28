import 'server-only';
import sharp from 'sharp';
import type { SocialAiMediaJob } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import type { ClientScope } from '@/shared/server/client-scope';
import { AI_VOICE_STYLES, maxVoiceTokens, voiceCostUsd } from '../../config/ai-media';
import type { ClipOptions, VoiceOptions } from '../../types/ai-media';
import { aiSettingsService } from '../ai/ai-settings.service';
import { mediaRepository } from '../media/media.repository';
import { bufferToReadableStream } from '../media/platform-resize';
import { getStorage } from '../storage/storage.factory';
import { clipPrompt } from './clip-prompt';
import { providerById } from './providers';
import { AiMediaError, type AiMediaProvider } from './providers/types';
import { wavSeconds } from './providers/wav';

const REFERENCE_MAX_EDGE = 1280;

interface RunResult {
  fileKey: string;
  seconds: number;
  costUsd: number;
}

function scopeOf(job: SocialAiMediaJob): ClientScope {
  return { organizationId: job.organizationId, customerIds: [job.customerId] };
}

async function runVoice(
  job: SocialAiMediaJob,
  provider: AiMediaProvider,
  apiKey: string
): Promise<RunResult> {
  const options = job.options as unknown as VoiceOptions;
  const style = AI_VOICE_STYLES.find((entry) => entry.id === options.style) ?? AI_VOICE_STYLES[0];
  const wav = await provider.makeVoice(apiKey, job.model, {
    script: job.prompt,
    voiceId: options.voiceId,
    style: style.hint,
    maxTokens: maxVoiceTokens(job.prompt),
  });
  const seconds = wavSeconds(wav);
  if (!seconds) throw new AiMediaError('The voice file from Google could not be read.', true);
  const stored = await getStorage().save(bufferToReadableStream(wav), {
    extension: 'wav',
    mimeType: 'audio/wav',
  });
  return { fileKey: stored.key, seconds, costUsd: voiceCostUsd(job.prompt, seconds) };
}

async function loadReference(job: SocialAiMediaJob, mediaId: string) {
  const media = await mediaRepository.findUsable(scopeOf(job), mediaId);
  if (!media || media.type !== 'IMAGE') {
    throw new AiMediaError('The reference picture is no longer in the library.', false);
  }
  const jpeg = await getStorage()
    .read(media.name)
    .then((bytes) =>
      sharp(bytes)
        .rotate()
        .resize(REFERENCE_MAX_EDGE, REFERENCE_MAX_EDGE, { fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 88 })
        .toBuffer()
    )
    .catch(() => {
      throw new AiMediaError('The reference picture could not be read.', false);
    });
  return { base64: jpeg.toString('base64'), mimeType: 'image/jpeg' };
}

async function runClip(
  job: SocialAiMediaJob,
  provider: AiMediaProvider,
  apiKey: string
): Promise<RunResult> {
  const options = job.options as unknown as ClipOptions;
  if (job.consentId) {
    // It may have been withdrawn while the run was waiting.
    const consent = await prisma.socialAiConsent.findFirst({
      where: {
        id: job.consentId,
        organizationId: job.organizationId,
        customerId: job.customerId,
        status: 'APPROVED',
      },
      select: { id: true },
    });
    if (!consent) throw new AiMediaError('The person’s consent is not approved any more.', false);
  }
  const reference = options.referenceMediaId
    ? await loadReference(job, options.referenceMediaId)
    : null;
  const body = await provider.makeClip(apiKey, job.model, {
    prompt: clipPrompt(job.prompt, options, job.consentId !== null),
    seconds: options.seconds,
    shape: options.shape,
    reference,
  });
  const stored = await getStorage().save(body, { extension: 'mp4', mimeType: 'video/mp4' });
  return { fileKey: stored.key, seconds: options.seconds, costUsd: job.costUsd.toNumber() };
}

/** Does one paid run. Never throws: the outcome, good or bad, is written on the row. */
export async function runAiMediaJob(jobId: string): Promise<void> {
  // Claimed once, so a job that the queue hands out twice cannot be paid for twice.
  const claimed = await prisma.socialAiMediaJob.updateMany({
    where: { id: jobId, status: 'QUEUED' },
    data: { status: 'RUNNING', startedAt: new Date() },
  });
  if (claimed.count === 0) return;
  const job = await prisma.socialAiMediaJob.findUniqueOrThrow({ where: { id: jobId } });

  try {
    const provider = providerById(job.provider);
    if (!provider) throw new AiMediaError('This AI service is not available any more.', false);
    const key = await aiSettingsService.resolveGeminiKey(scopeOf(job));
    if (!key) throw new AiMediaError('This client has no Gemini key any more.', false);
    const result = await (job.kind === 'VOICE' ? runVoice : runClip)(job, provider, key.apiKey);
    await prisma.socialAiMediaJob.update({
      where: { id: jobId },
      data: { ...result, status: 'READY', error: null },
    });
  } catch (error) {
    if (!(error instanceof AiMediaError)) console.error('[ai-media] run failed', jobId, error);
    const known = error instanceof AiMediaError;
    await prisma.socialAiMediaJob.update({
      where: { id: jobId },
      data: {
        status: 'FAILED',
        error: known ? error.message.slice(0, 500) : 'Something went wrong while making this.',
        // Unknown trouble may have come after the paid part, so its cost keeps counting.
        ...(known && !error.charged ? { costUsd: 0 } : {}),
      },
    });
  }
}

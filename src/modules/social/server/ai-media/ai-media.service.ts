import 'server-only';
import type {
  Prisma,
  SocialAiConsent,
  SocialAiConsentStatus,
  SocialAiMediaJob,
} from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { logAudit } from '@/shared/server/audit.service';
import { singleAssignedCustomerId, type ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import { clipCostUsd, voiceCostUsd } from '../../config/ai-media';
import type {
  AiConsentItem,
  AiMediaJobItem,
  AiMediaOverview,
  ClipOptions,
  VoiceOptions,
} from '../../types/ai-media';
import type { MediaItem } from '../../types/media';
import { aiSettingsService } from '../ai/ai-settings.service';
import { brandKitService } from '../ai/brand-kit.service';
import { mediaRepository } from '../media/media.repository';
import { mediaService } from '../media/media.service';
import { createLocalFileResponse } from '../storage/local-file-response';
import { getStorage } from '../storage/storage.factory';
import { enqueueAiMedia } from './ai-media.queue';
import type { MakeClipBody, MakeVoiceBody } from './ai-media.schema';
import { currentProvider } from './providers';

const LIST_SIZE = 20;
/** A run that takes longer lost its worker (e.g. a restart). */
const STUCK_RUNNING_MS = 15 * 60 * 1000;
const STUCK_QUEUED_MS = 60 * 60 * 1000;
const QUEUE_WAIT_MS = 5_000;
const DEFAULT_PRIMARY = '#2233FF';
const HEX = /^#[0-9a-f]{6}$/i;

export interface AiMediaClient {
  scope: ClientScope;
  customerId: string;
}

/** AI voice, clips and consents always belong to one client: its key, its limit, its library. */
export function aiMediaClient(scope: ClientScope): AiMediaClient {
  const customerId = singleAssignedCustomerId(scope);
  if (!customerId) throw new HttpError(400, 'Pick a single client first.');
  return { scope, customerId };
}

function monthStart(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

async function spentThisMonth(
  db: Prisma.TransactionClient,
  customerId: string
): Promise<number> {
  const { _sum } = await db.socialAiMediaJob.aggregate({
    where: { customerId, createdAt: { gte: monthStart() } },
    _sum: { costUsd: true },
  });
  return _sum.costUsd?.toNumber() ?? 0;
}

async function closeStuckRuns(customerId: string): Promise<void> {
  const now = Date.now();
  await prisma.socialAiMediaJob.updateMany({
    where: { customerId, status: 'RUNNING', startedAt: { lt: new Date(now - STUCK_RUNNING_MS) } },
    data: { status: 'FAILED', error: 'This was cut off. Check your Google usage before a new try.' },
  });
  await prisma.socialAiMediaJob.updateMany({
    where: { customerId, status: 'QUEUED', createdAt: { lt: new Date(now - STUCK_QUEUED_MS) } },
    data: { status: 'FAILED', error: 'This never started. Nothing was charged.', costUsd: 0 },
  });
}

type JobRow = SocialAiMediaJob & { consent?: { status: SocialAiConsentStatus } | null };

export function toJobItem(job: JobRow): AiMediaJobItem {
  return {
    id: job.id,
    kind: job.kind === 'VOICE' ? 'voice' : 'clip',
    status: job.status.toLowerCase() as AiMediaJobItem['status'],
    prompt: job.prompt,
    shape: job.kind === 'CLIP' ? (job.options as unknown as ClipOptions).shape : null,
    costUsd: job.costUsd.toNumber(),
    seconds: job.seconds?.toNumber() ?? null,
    error: job.error,
    consentWithdrawn: Boolean(job.consent && job.consent.status !== 'APPROVED'),
    createdAt: job.createdAt.toISOString(),
  };
}

function toConsentItem(consent: SocialAiConsent): AiConsentItem {
  return {
    id: consent.id,
    kind: consent.kind === 'VOICE' ? 'voice' : 'photo',
    personName: consent.personName,
    purpose: consent.purpose,
    status: consent.status.toLowerCase() as AiConsentItem['status'],
    hasRecording: consent.recordingKey !== null,
    spokenCode: consent.spokenCode,
    createdAt: consent.createdAt.toISOString(),
  };
}

async function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`No answer in ${ms} ms`)), ms);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

interface NewRun {
  kind: 'VOICE' | 'CLIP';
  model: string;
  prompt: string;
  options: VoiceOptions | ClipOptions;
  consentId: string | null;
  costUsd: number;
}

/**
 * Books the cost and queues the run. The client's row is locked while the month is added up, so two
 * runs started at the same moment cannot both use the last of the limit.
 */
async function startRun(
  { scope, customerId }: AiMediaClient,
  userId: string,
  shownCostUsd: number,
  run: NewRun
): Promise<AiMediaJobItem> {
  if (run.costUsd > shownCostUsd + 0.00005) {
    throw new HttpError(409, 'The price has changed. Reload the page to see the new one.');
  }
  if (!(await aiSettingsService.resolveGeminiKey(scope))) {
    throw new HttpError(
      503,
      'AI voice and video need a Gemini key for this client. An admin adds it on the AI assistant page.'
    );
  }

  const job = await prisma.$transaction(async (tx) => {
    const [customer] = await tx.$queryRaw<{ limitUsd: Prisma.Decimal }[]>`
      SELECT ai_media_monthly_limit_usd AS limitUsd FROM social_customers
      WHERE id = ${customerId} AND organizationId = ${scope.organizationId} AND deletedAt IS NULL
      FOR UPDATE`;
    if (!customer) throw new HttpError(404, 'Not found');
    const limitUsd = Number(customer.limitUsd);
    if (limitUsd <= 0) {
      throw new HttpError(
        403,
        'AI voice and video are off for this client. An admin sets a monthly limit first.'
      );
    }
    const spentUsd = await spentThisMonth(tx, customerId);
    if (spentUsd + run.costUsd > limitUsd) {
      throw new HttpError(
        429,
        `This would go over the client's monthly limit of $${limitUsd.toFixed(2)} ($${spentUsd.toFixed(2)} used).`
      );
    }
    return tx.socialAiMediaJob.create({
      data: {
        organizationId: scope.organizationId,
        customerId,
        provider: currentProvider.id,
        createdById: userId,
        ...run,
        options: run.options as unknown as Prisma.InputJsonValue,
      },
    });
  });

  try {
    // Without Redis `add` waits instead of failing. A late delivery finds the row closed below.
    await within(QUEUE_WAIT_MS, enqueueAiMedia(job.id));
  } catch (error) {
    console.error('[ai-media] could not queue', error);
    await prisma.socialAiMediaJob.updateMany({
      where: { id: job.id, status: 'QUEUED' },
      data: { status: 'FAILED', costUsd: 0, error: 'This could not be started.' },
    });
    throw new HttpError(503, 'This could not be started. Try again in a moment.');
  }
  return toJobItem(job);
}

async function findJob({ scope, customerId }: AiMediaClient, id: string) {
  const job = await prisma.socialAiMediaJob.findFirst({
    where: { id, organizationId: scope.organizationId, customerId, deletedAt: null },
    include: { consent: { select: { status: true } } },
  });
  if (!job) throw new HttpError(404, 'Not found');
  return job;
}

async function checkVideoJobs(client: AiMediaClient, jobIds: string[]): Promise<void> {
  const jobs = await prisma.socialAiMediaJob.findMany({
    where: {
      id: { in: jobIds },
      organizationId: client.scope.organizationId,
      customerId: client.customerId,
      status: 'READY',
      deletedAt: null,
    },
    select: { consent: { select: { status: true, personName: true } } },
  });
  if (jobs.length !== new Set(jobIds).size) {
    throw new HttpError(404, 'The voice or clip of this video was not found.');
  }
  const blocked = jobs.find((job) => job.consent && job.consent.status !== 'APPROVED');
  if (blocked) {
    throw new HttpError(403, `${blocked.consent!.personName}’s consent is not approved any more.`);
  }
}

export const aiMediaService = {
  async overview(client: AiMediaClient, canManage: boolean): Promise<AiMediaOverview> {
    const { scope, customerId } = client;
    await closeStuckRuns(customerId);
    const [customer, geminiKey, spentUsd, kit, jobs, consents] = await Promise.all([
      prisma.socialCustomer.findFirst({
        where: { id: customerId, organizationId: scope.organizationId, deletedAt: null },
        select: { name: true, aiMediaMonthlyLimitUsd: true },
      }),
      aiSettingsService.resolveGeminiKey(scope),
      spentThisMonth(prisma, customerId),
      brandKitService.get(scope),
      prisma.socialAiMediaJob.findMany({
        where: { organizationId: scope.organizationId, customerId, deletedAt: null },
        include: { consent: { select: { status: true } } },
        orderBy: { createdAt: 'desc' },
        take: LIST_SIZE,
      }),
      prisma.socialAiConsent.findMany({
        where: {
          organizationId: scope.organizationId,
          customerId,
          // A voice that was never recorded is nothing yet.
          OR: [{ recordingKey: { not: null } }, { status: 'WITHDRAWN' }],
        },
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    if (!customer) throw new HttpError(404, 'Not found');
    const primary = kit.primary_colour.trim();
    const onPrimary = kit.text_colour.trim();
    return {
      clientName: customer.name,
      payer: geminiKey && (geminiKey.source === 'client' ? 'client' : 'agency'),
      limitUsd: customer.aiMediaMonthlyLimitUsd.toNumber(),
      spentUsd,
      canManage,
      brand: {
        name: kit.brand_name.trim() || customer.name,
        primary: HEX.test(primary) ? primary : DEFAULT_PRIMARY,
        onPrimary: HEX.test(onPrimary) ? onPrimary : '#FFFFFF',
      },
      jobs: jobs.map(toJobItem),
      consents: consents.map(toConsentItem),
    };
  },

  makeVoice(client: AiMediaClient, userId: string, body: MakeVoiceBody): Promise<AiMediaJobItem> {
    return startRun(client, userId, body.shownCostUsd, {
      kind: 'VOICE',
      model: currentProvider.voiceModel(),
      prompt: body.script,
      options: { voiceId: body.voiceId, style: body.style },
      consentId: null,
      costUsd: voiceCostUsd(body.script),
    });
  },

  async makeClip(
    client: AiMediaClient,
    userId: string,
    body: MakeClipBody
  ): Promise<AiMediaJobItem> {
    if (body.referenceMediaId) {
      const media = await mediaRepository.findUsable(client.scope, body.referenceMediaId);
      if (!media || media.type !== 'IMAGE') {
        throw new HttpError(400, 'Pick a picture from this client’s library.');
      }
    }
    const consentId = body.referenceMediaId && body.realPerson ? body.consentId! : null;
    if (consentId) {
      const consent = await prisma.socialAiConsent.findFirst({
        where: {
          id: consentId,
          organizationId: client.scope.organizationId,
          customerId: client.customerId,
          kind: 'PHOTO',
          status: 'APPROVED',
        },
        select: { id: true },
      });
      if (!consent) throw new HttpError(403, 'This person’s consent is not approved.');
    }
    return startRun(client, userId, body.shownCostUsd, {
      kind: 'CLIP',
      model: currentProvider.clipModel(),
      prompt: body.prompt,
      options: {
        seconds: body.seconds,
        shape: body.shape,
        dialogue: body.dialogue || null,
        dialogueLanguage: body.dialogue ? (body.dialogueLanguage ?? 'Hinglish') : null,
        referenceMediaId: body.referenceMediaId ?? null,
      },
      consentId,
      costUsd: clipCostUsd(body.seconds),
    });
  },

  async file(client: AiMediaClient, id: string, range: string | null): Promise<Response> {
    const job = await findJob(client, id);
    if (job.status !== 'READY' || !job.fileKey) throw new HttpError(404, 'Not found');
    if (job.consent && job.consent.status !== 'APPROVED') {
      throw new HttpError(403, 'The person in this clip took their consent back.');
    }
    return privateFile(job.fileKey, range);
  },

  /** Takes a run off the list and deletes its file. Its cost still counts this month. */
  async remove(client: AiMediaClient, id: string): Promise<void> {
    const job = await findJob(client, id);
    if (job.status === 'QUEUED' || job.status === 'RUNNING') {
      throw new HttpError(409, 'Wait until this is finished.');
    }
    await prisma.socialAiMediaJob.update({
      where: { id },
      data: { deletedAt: new Date(), fileKey: null },
    });
    if (job.fileKey) await getStorage().remove(job.fileKey);
  },

  /** Saves the video that the browser put together into the client's library, marked as AI-made. */
  async saveVideo(
    client: AiMediaClient,
    jobIds: string[],
    input: { fileName: string; body: ReadableStream<Uint8Array> | null; declaredSize?: number }
  ): Promise<MediaItem> {
    await checkVideoJobs(client, jobIds);
    const media = await mediaService.upload({
      scope: client.scope,
      format: 'reel',
      aiGenerated: true,
      ...input,
    });
    try {
      // The upload takes a while, and a consent can be taken back meanwhile.
      await checkVideoJobs(client, jobIds);
    } catch (error) {
      await mediaService.remove(client.scope, media.id);
      throw error;
    }
    return media;
  },

  async setLimit({ scope, customerId }: AiMediaClient, limitUsd: number): Promise<void> {
    const { count } = await prisma.socialCustomer.updateMany({
      where: { id: customerId, organizationId: scope.organizationId, deletedAt: null },
      data: { aiMediaMonthlyLimitUsd: limitUsd },
    });
    if (count === 0) throw new HttpError(404, 'Not found');
    await logAudit({
      action: 'ai_media.limit_changed',
      targetType: 'SocialCustomer',
      targetId: customerId,
      metadata: { limitUsd },
    });
  },
};

/** Runs and consent recordings are only for signed-in people of this client, so no shared cache. */
export async function privateFile(key: string, range: string | null): Promise<Response> {
  const response = await createLocalFileResponse(key, range);
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}

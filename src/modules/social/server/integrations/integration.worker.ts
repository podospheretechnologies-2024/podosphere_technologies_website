import 'server-only';
import { Worker, type Job } from 'bullmq';
import { createQueueConnection } from '@/shared/lib/queue';
import {
  getIntegrationQueue,
  closeIntegrationQueue,
  INTEGRATION_JOB,
  INTEGRATION_QUEUE_NAME,
} from './integration.queue';
import { prisma } from '@/shared/lib/prisma';
import { postSalesRepository } from '../post-sales/post-sales.repository';

async function processDataDeletion(integrationId: string) {
  console.log(`[integration-worker] Deleting data for integration ${integrationId}...`);
  // Webhook events hang on the account id, not on the channel's row.
  const channel = await prisma.socialIntegration.findUnique({
    where: { id: integrationId },
    select: { organizationId: true, internalId: true, providerIdentifier: true },
  });
  // Hard delete to fulfill Meta data deletion requirements
  await prisma.$transaction([
    ...(await postSalesRepository.forgetChannel(integrationId)),
    prisma.socialPostError.deleteMany({ where: { post: { integrationId } } }),
    prisma.socialTagsOnPosts.deleteMany({ where: { post: { integrationId } } }),
    prisma.socialPost.deleteMany({ where: { integrationId } }),
    prisma.socialExternalPost.deleteMany({ where: { integrationId } }),
    prisma.socialInsightDaily.deleteMany({ where: { integrationId } }),
    prisma.socialAudienceSnapshot.deleteMany({ where: { integrationId } }),
    prisma.socialSyncState.deleteMany({ where: { integrationId } }),
    prisma.socialLeadForm.deleteMany({ where: { integrationId } }),
    ...(channel
      ? [
          prisma.socialMetaEvent.deleteMany({
            where: {
              organizationId: channel.organizationId,
              accountId: channel.internalId,
              object: channel.providerIdentifier === 'instagram' ? 'instagram' : 'page',
            },
          }),
          // Reviews picked from this channel's comments and messages.
          prisma.socialReviewCard.deleteMany({
            where: {
              organizationId: channel.organizationId,
              inboxMessage: { thread: { channelInternalId: channel.internalId } },
            },
          }),
        ]
      : []),
    prisma.socialWebhookIntegration.deleteMany({ where: { integrationId } }),
    prisma.socialIntegration.deleteMany({ where: { id: integrationId } }),
  ]);
  console.log(`[integration-worker] Data deletion complete for ${integrationId}`);
}

async function deleteChannels(integrationIds: string[]): Promise<void> {
  for (const integrationId of integrationIds) {
    await processDataDeletion(integrationId);
  }
}

interface DeletionRequestJob {
  confirmationCode: string;
  /** Set when an owner or admin confirmed a form request: the channels they agreed to delete. */
  organizationId?: string;
  integrationIds?: string[];
}

/** A request from the public form: only runs once an owner or admin confirmed it. */
async function processFormRequest(
  request: { id: string; email: string | null; status: string },
  { organizationId, integrationIds }: DeletionRequestJob
) {
  if (request.status !== 'confirmed' || !organizationId || !integrationIds) {
    // Requests queued before confirmation existed go back to the list in Settings.
    if (request.status === 'processing') {
      await prisma.dataDeletionRequest.update({
        where: { id: request.id },
        data: { status: 'received' },
      });
    }
    console.warn(
      `[integration-worker] DataDeletionRequest ${request.id} is not confirmed; skipped`
    );
    return { ok: false, reason: 'not_confirmed' };
  }

  const channels = await prisma.socialIntegration.findMany({
    where: {
      id: { in: integrationIds },
      organizationId,
      providerIdentifier: { in: ['facebook', 'instagram'] },
    },
    select: { id: true },
  });
  await deleteChannels(channels.map((channel) => channel.id));

  // Other open requests with the same email asked for the same data.
  await prisma.dataDeletionRequest.updateMany({
    where: {
      email: request.email,
      source: 'web_form',
      status: { in: ['received', 'processing', 'confirmed'] },
    },
    data: { status: 'completed', completedAt: new Date() },
  });
  return { ok: true, deleted: channels.length };
}

export async function processDeletionRequest(job: DeletionRequestJob) {
  const { confirmationCode } = job;
  const request = await prisma.dataDeletionRequest.findUnique({
    where: { confirmationCode },
  });
  if (!request) {
    console.warn(`[integration-worker] No DataDeletionRequest for code ${confirmationCode}`);
    return { ok: false, reason: 'not_found' };
  }
  if (request.source === 'web_form') return processFormRequest(request, job);

  await prisma.dataDeletionRequest.update({
    where: { id: request.id },
    data: { status: 'processing' },
  });

  // Meta's signed callback: the channels this Facebook user connected.
  const channels = request.metaUserId
    ? await prisma.socialIntegration.findMany({
        where: {
          providerIdentifier: { in: ['facebook', 'instagram'] },
          additionalSettings: { path: '$.metaUserId', equals: request.metaUserId },
        },
        select: { id: true },
      })
    : [];
  await deleteChannels(channels.map((channel) => channel.id));

  await prisma.dataDeletionRequest.update({
    where: { id: request.id },
    data: { status: 'completed', completedAt: new Date() },
  });

  console.log(
    `[integration-worker] DataDeletionRequest ${confirmationCode} completed (${channels.length} integrations)`
  );
  return { ok: true, deleted: channels.length };
}

function processJob(job: Job) {
  switch (job.name) {
    case INTEGRATION_JOB.deleteData:
      return processDataDeletion(job.data.integrationId);
    case INTEGRATION_JOB.processDeletionRequest:
      return processDeletionRequest(job.data as DeletionRequestJob);
    default:
      throw new Error(`Unknown job "${job.name}"`);
  }
}

export async function startIntegrationWorker(): Promise<{ close(): Promise<void> }> {
  const worker = new Worker(INTEGRATION_QUEUE_NAME, processJob, {
    connection: createQueueConnection(),
    concurrency: 1,
  });

  worker.on('failed', (job, error) => {
    console.error(`[integration-worker] ${job?.name} failed: ${error.message}`);
  });

  return {
    async close() {
      await worker.close();
      await closeIntegrationQueue();
    },
  };
}

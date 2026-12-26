import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { prisma } from '@/shared/lib/prisma';
import { HttpError } from '@/shared/server/http-error';
import { logAudit } from '@/shared/server/audit.service';
import type { DeletionRequestsResponse } from '../../types/deletion-request';
import { notificationService } from '../notifications/notification.service';
import { getIntegrationQueue, INTEGRATION_JOB } from './integration.queue';

/*
 * Requests from the public /data-deletion form. Sending the form deletes nothing: an owner or admin
 * of the workspace the email belongs to decides in Settings.
 * received -> confirmed -> completed, or received -> declined.
 */

const WEB_FORM = 'web_form';
/** `processing` is what the form saved before requests had to be confirmed. */
const UNDECIDED = ['received', 'processing'];
/** A confirmed request can be confirmed again when its deletion did not finish. */
const OPEN = [...UNDECIDED, 'confirmed'];

export const decideDeletionRequestSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('confirm'),
    /** The channels shown on screen: nothing else may be deleted. */
    channelIds: z.array(z.string().min(1).max(64)).max(500),
  }),
  z.object({ action: z.literal('decline') }),
]);

async function notifyWorkspace(email: string): Promise<void> {
  const user = await prisma.user.findFirst({
    where: { email, deletedAt: null },
    select: { organizationId: true },
  });
  if (user) await notificationService.dataDeletionRequested(user.organizationId, email);
}

async function workspaceEmails(organizationId: string): Promise<string[]> {
  const users = await prisma.user.findMany({
    where: { organizationId, deletedAt: null },
    select: { email: true },
  });
  return users.map((user) => user.email);
}

/** The Facebook and Instagram channels a confirmed request deletes, with their number of posts. */
async function affectedChannels(organizationId: string) {
  const channels = await prisma.socialIntegration.findMany({
    where: { organizationId, providerIdentifier: { in: ['facebook', 'instagram'] } },
    select: { id: true, name: true, providerIdentifier: true },
    orderBy: { name: 'asc' },
  });
  const counts = await prisma.socialPost.groupBy({
    by: ['integrationId'],
    where: {
      integrationId: { in: channels.map((channel) => channel.id) },
      parentPostId: null,
      deletedAt: null,
    },
    _count: { _all: true },
  });
  const byChannel = new Map(counts.map((row) => [row.integrationId, row._count._all]));
  return channels.map((channel) => ({
    id: channel.id,
    name: channel.name,
    provider: channel.providerIdentifier,
    posts: byChannel.get(channel.id) ?? 0,
  }));
}

async function loadRequest(organizationId: string, id: string, statuses: string[]) {
  const request = await prisma.dataDeletionRequest.findFirst({
    where: {
      id,
      source: WEB_FORM,
      status: { in: statuses },
      email: { in: await workspaceEmails(organizationId) },
    },
  });
  if (!request) throw new HttpError(404, 'This request was not found or is already closed');
  return request;
}

export const deletionRequestService = {
  /** Records a form request. The answer never depends on whether the email is known. */
  async receive(input: { email: string; workspaceName?: string }): Promise<string> {
    const confirmationCode = createHash('sha256')
      .update(`${input.email}:${randomBytes(8).toString('hex')}`)
      .digest('hex')
      .slice(0, 16);
    await prisma.dataDeletionRequest.create({
      data: {
        confirmationCode,
        email: input.email,
        workspaceName: input.workspaceName ?? null,
        status: 'received',
        source: WEB_FORM,
      },
    });
    void notifyWorkspace(input.email).catch((error) =>
      console.error('[data-deletion] notify failed', error)
    );
    return confirmationCode;
  },

  /** Open requests of this workspace's own people, the latest one per email. */
  async listOpen(organizationId: string): Promise<DeletionRequestsResponse> {
    const rows = await prisma.dataDeletionRequest.findMany({
      where: {
        source: WEB_FORM,
        status: { in: OPEN },
        email: { in: await workspaceEmails(organizationId) },
      },
      orderBy: { createdAt: 'desc' },
      distinct: ['email'],
    });
    return {
      requests: rows.map((row) => ({
        id: row.id,
        email: row.email ?? '',
        workspaceName: row.workspaceName,
        confirmed: row.status === 'confirmed',
        createdAt: row.createdAt.toISOString(),
      })),
      channels: rows.length > 0 ? await affectedChannels(organizationId) : [],
    };
  },

  async confirm(organizationId: string, id: string, channelIds: string[]): Promise<void> {
    const request = await loadRequest(organizationId, id, OPEN);
    const current = (await affectedChannels(organizationId)).map((channel) => channel.id);
    const seen = new Set(channelIds);
    if (current.length !== seen.size || current.some((channelId) => !seen.has(channelId))) {
      throw new HttpError(409, 'Your channels have changed. Check the list and confirm again.');
    }

    // Someone else may have declined it in the meantime.
    const { count } = await prisma.dataDeletionRequest.updateMany({
      where: { id: request.id, status: { in: OPEN } },
      data: { status: 'confirmed' },
    });
    if (count === 0) throw new HttpError(409, 'This request is already closed');
    try {
      await getIntegrationQueue().add(INTEGRATION_JOB.processDeletionRequest, {
        confirmationCode: request.confirmationCode,
        organizationId,
        integrationIds: current,
      });
    } catch (error) {
      await prisma.dataDeletionRequest.update({
        where: { id: request.id },
        data: { status: 'received' },
      });
      throw error;
    }
    await logAudit({
      action: 'data_deletion.confirm',
      targetType: 'data_deletion_request',
      targetId: request.id,
      metadata: { channels: current.length },
    });
  },

  /** Also closes older open requests with the same email. */
  async decline(organizationId: string, id: string): Promise<void> {
    const request = await loadRequest(organizationId, id, UNDECIDED);
    await prisma.dataDeletionRequest.updateMany({
      where: { email: request.email, source: WEB_FORM, status: { in: UNDECIDED } },
      data: { status: 'declined', completedAt: new Date() },
    });
    await logAudit({
      action: 'data_deletion.decline',
      targetType: 'data_deletion_request',
      targetId: request.id,
    });
  },
};

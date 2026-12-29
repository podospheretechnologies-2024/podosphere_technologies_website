import 'server-only';
import type { SocialIntegration } from '@/generated/prisma/client';
import { getServerEnv } from '@/shared/lib/env';
import { prisma } from '@/shared/lib/prisma';
import { customerIdFilter, type ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import { integrationRepository } from '../integrations/integration.repository';
import { integrationService } from '../integrations/integration.service';
import {
  GraphApiError,
  graphPost,
  type GraphConfig,
} from '../integrations/providers/meta/graph-client';
import type { ChannelThread, InboxChannel, SentMessage } from './inbox-channels';

/** Meta's "too fast" for messages: 613, and the hourly quotas of Instagram and Messenger. */
const MESSAGING_RATE_CODES = new Set([613, 80002, 80006]);
const MESSAGING_WINDOW_SUBCODES = new Set([2018278, 2534022, 2534014]);

export function graphConfig(): GraphConfig {
  const env = getServerEnv();
  return { version: env.META_GRAPH_VERSION, appSecret: env.META_APP_SECRET || undefined };
}

function pageIdForIntegration(integration: SocialIntegration): string {
  if (integration.providerIdentifier === 'facebook') {
    return integration.internalId;
  }
  const settings = integration.additionalSettings as { facebookPageId?: string } | null;
  const pageId = settings?.facebookPageId;
  if (!pageId) {
    throw new HttpError(
      400,
      'This Instagram channel has no linked Facebook Page. Reconnect the channel and try again.'
    );
  }
  return pageId;
}

function mapGraphError(error: unknown): never {
  if (error instanceof GraphApiError) {
    if (error.isAuthError) {
      throw new HttpError(
        503,
        'The Page token expired. Reconnect the Facebook or Instagram channel.'
      );
    }
    if (error.isRateLimitError || MESSAGING_RATE_CODES.has(error.code ?? 0)) {
      throw new HttpError(429, 'Meta asked us to slow down. Try again in a few minutes.');
    }
    const msg = error.message.toLowerCase();
    if (
      MESSAGING_WINDOW_SUBCODES.has(error.subcode ?? -1) ||
      msg.includes('24 hour') ||
      msg.includes('24-hour') ||
      msg.includes('messaging window')
    ) {
      throw new HttpError(
        400,
        'Outside the 24-hour messaging window. The contact must message you again before you can reply.'
      );
    }
    if (error.code === 10 || error.code === 200 || error.code === 294) {
      throw new HttpError(
        403,
        `Meta permission denied: ${error.message}. pages_manage_engagement / instagram_manage_comments / pages_messaging may need App Review.`
      );
    }
    throw new HttpError(502, `Meta: ${error.message}`);
  }
  throw error;
}

/** With `channelId`, a dead token also marks that channel, so every screen asks to reconnect it. */
export async function callGraph<T>(fn: () => Promise<T>, channelId?: string): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (channelId && error instanceof GraphApiError && error.isAuthError) {
      await integrationRepository
        .markRefreshNeeded(channelId)
        .catch((cause) => console.error('[inbox] could not mark the channel', cause));
    }
    mapGraphError(error);
  }
}

/** The connected account a chat belongs to, limited to the clients in `scope`. */
export async function resolveChannel(
  scope: ClientScope,
  thread: Omit<ChannelThread, 'externalId'>
): Promise<SocialIntegration> {
  const provider = thread.platform === 'instagram' ? 'instagram' : 'facebook';
  if (thread.channelInternalId) {
    const byChannel = await prisma.socialIntegration.findFirst({
      where: {
        organizationId: thread.organizationId,
        providerIdentifier: provider,
        internalId: thread.channelInternalId,
        deletedAt: null,
        disabled: false,
        ...(scope.customerIds === 'all' ? {} : { customerId: customerIdFilter(scope.customerIds) }),
      },
    });
    if (byChannel) return byChannel;
  }

  const matches = await prisma.socialIntegration.findMany({
    where: {
      organizationId: thread.organizationId,
      providerIdentifier: provider,
      deletedAt: null,
      disabled: false,
      ...(thread.customerId
        ? { customerId: thread.customerId }
        : scope.customerIds === 'all'
          ? {}
          : { customerId: customerIdFilter(scope.customerIds) }),
    },
    orderBy: { createdAt: 'asc' },
    take: 5,
  });
  if (matches.length === 0) {
    throw new HttpError(
      400,
      `Connect a ${provider === 'instagram' ? 'Instagram' : 'Facebook'} channel for this client before replying.`
    );
  }
  return matches[0];
}

/**
 * Meta sends the private message after an Instagram comment through the linked Page and asks for
 * `pages_messaging`, which our Instagram login does not request. When the same Page is also
 * connected for this organization and client, its token has it.
 */
async function privateReplyToken(integration: SocialIntegration, pageId: string): Promise<string> {
  if (integration.providerIdentifier === 'instagram') {
    const page = await prisma.socialIntegration.findFirst({
      where: {
        organizationId: integration.organizationId,
        customerId: integration.customerId,
        providerIdentifier: 'facebook',
        internalId: pageId,
        deletedAt: null,
        disabled: false,
      },
    });
    const token = page ? await integrationService.getAccessToken(page).catch(() => '') : '';
    if (token) return token;
  }
  return integrationService.getAccessToken(integration);
}

async function sendMessage(
  scope: ClientScope,
  thread: ChannelThread,
  message: Record<string, unknown>
): Promise<SentMessage> {
  const integration = await resolveChannel(scope, thread);
  const token = await integrationService.getAccessToken(integration);
  const pageId = pageIdForIntegration(integration);
  const created = await callGraph(
    () =>
      graphPost<{ message_id?: string }>(graphConfig(), `${pageId}/messages`, token, {
        recipient: { id: thread.externalId },
        messaging_type: 'RESPONSE',
        message,
      }),
    integration.id
  );
  return { externalId: created.message_id ?? null, integration };
}

export const metaInboxChannel: InboxChannel = {
  async replyToComment(scope, thread, commentId, text): Promise<SentMessage> {
    const integration = await resolveChannel(scope, thread);
    const token = await integrationService.getAccessToken(integration);
    const edge = thread.platform === 'instagram' ? 'replies' : 'comments';
    const created = await callGraph(
      () =>
        graphPost<{ id?: string }>(graphConfig(), `${commentId}/${edge}`, token, { message: text }),
      integration.id
    );
    return { externalId: created.id ?? null, integration };
  },

  sendDirect: (scope, thread, text) => sendMessage(scope, thread, { text }),

  // One file per message, though Meta also takes several pictures at once: then every file has its
  // own id, so a send that stops half way can be told apart and the echoes are recognised.
  sendFile: (scope, thread, { type, publicUrl }) =>
    sendMessage(scope, thread, { attachment: { type, payload: { url: publicUrl } } }),

  async sendPrivateReply(scope, thread, commentId, text): Promise<SentMessage> {
    const integration = await resolveChannel(scope, thread);
    const pageId = pageIdForIntegration(integration);
    const token = await privateReplyToken(integration, pageId);
    const created = await callGraph(() =>
      graphPost<{ message_id?: string }>(graphConfig(), `${pageId}/messages`, token, {
        recipient: { comment_id: commentId },
        message: { text },
      })
    );
    return { externalId: created.message_id ?? null, integration };
  },
};

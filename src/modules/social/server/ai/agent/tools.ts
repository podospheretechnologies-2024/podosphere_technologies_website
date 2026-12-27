import 'server-only';
import { betaZodTool } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import { lastDays } from '@/shared/lib/metric-window';
import { prisma } from '@/shared/lib/prisma';
import { scopeWhere, type ClientScope } from '@/shared/server/client-scope';
import { orgTimeZone } from '@/shared/server/org-time-zone';
import { analyticsService } from '../../analytics/analytics.service';
import { inboxService } from '../../inbox/inbox.service';
import { customerIdFromScope } from '../claude.client';

const DAY_MS = 24 * 60 * 60 * 1000;

export type AgentToolContext = {
  scope: ClientScope;
  threadId: string;
  /** Portal chat: analytics / posts / leads only — no draft or reply write tools. */
  readOnly?: boolean;
};

type AnalyticsSummary = Awaited<ReturnType<typeof analyticsService.summary>>;

/**
 * A client is not told about failed posts or how many drafts the agency has: the team is, and the
 * rest of the portal says nothing about them either.
 */
function publishingFacts(summary: AnalyticsSummary, forClient: boolean) {
  const { published, scheduled } = summary.totals;
  return forClient
    ? { totals: { published, scheduled } }
    : { totals: summary.totals, successRate: summary.successRate };
}

function channelFacts(channel: AnalyticsSummary['channels'][number], forClient: boolean) {
  return {
    name: channel.name,
    provider: channel.providerName,
    published: channel.published,
    ...(forClient ? {} : { failed: channel.failed }),
    metrics: channel.metrics,
  };
}

type Lead = Awaited<ReturnType<typeof inboxService.listLeads>>[number];

/** What the Leads page of the portal shows: nothing about who works on it or what failed to send. */
function leadFacts(lead: Lead, forClient: boolean) {
  if (!forClient) return lead;
  const { id, source, name, email, phone, stage, score, adName, createdAt } = lead;
  return { id, source, name, email, phone, stage, score, adName, createdAt };
}

function compactJson(value: unknown): string {
  return JSON.stringify(value);
}

/** Read + write tools. Scope is closed over from the session — never taken from model args. */
export function buildAgentTools(ctx: AgentToolContext) {
  const { scope, threadId, readOnly: forClient = false } = ctx;
  const customerId = customerIdFromScope(scope);

  const getAnalytics = betaZodTool({
    name: 'get_analytics',
    description:
      'Summarise publishing and engagement analytics for the current client scope over a date range.',
    inputSchema: z.object({
      startDate: z.string().describe('ISO-8601 start datetime (inclusive)'),
      endDate: z.string().describe('ISO-8601 end datetime (exclusive or end of range)'),
    }),
    run: async (args) => {
      const summary = await analyticsService.summary(
        scope.organizationId,
        { startDate: args.startDate, endDate: args.endDate },
        scope.customerIds
      );
      return compactJson({
        ...publishingFacts(summary, forClient),
        channels: summary.channels.map((c) => ({ id: c.id, ...channelFacts(c, forClient) })),
        topPosts: summary.posts.slice(0, 8).map((p) => ({
          id: p.id,
          content: p.content.slice(0, 160),
          publishDate: p.publishDate,
          channel: p.channel.name,
          metrics: p.metrics,
        })),
      });
    },
  });

  const listScheduledPosts = betaZodTool({
    name: 'list_scheduled_posts',
    description: 'List upcoming queued (scheduled) posts in the current client scope.',
    inputSchema: z.object({
      from: z.string().optional().describe('ISO-8601 start; default now'),
      to: z.string().optional().describe('ISO-8601 end; default 30 days from now'),
      limit: z.number().int().min(1).max(50).optional(),
    }),
    run: async (args) => {
      const from = args.from ? new Date(args.from) : new Date();
      const to = args.to ? new Date(args.to) : new Date(Date.now() + 30 * DAY_MS);
      const limit = args.limit ?? 20;
      const rows = await prisma.socialPost.findMany({
        where: {
          ...scopeWhere(scope),
          deletedAt: null,
          parentPostId: null,
          state: 'QUEUE',
          publishDate: { gte: from, lt: to },
        },
        select: {
          id: true,
          group: true,
          content: true,
          publishDate: true,
          state: true,
          integration: { select: { id: true, name: true, providerIdentifier: true } },
        },
        orderBy: { publishDate: 'asc' },
        take: limit,
      });
      return compactJson({
        count: rows.length,
        posts: rows.map((row) => ({
          id: row.id,
          group: row.group,
          content: row.content.slice(0, 200),
          publishDate: row.publishDate.toISOString(),
          channel: row.integration.name,
          provider: row.integration.providerIdentifier,
        })),
      });
    },
  });

  const listLeads = betaZodTool({
    name: 'list_leads',
    description: 'List leads in the current client scope, optionally filtered by pipeline stage.',
    inputSchema: z.object({
      stage: z.string().optional().describe('Pipeline stage, e.g. new, contacted, qualified'),
    }),
    run: async (args) => {
      const leads = await inboxService.listLeads(scope, { stage: args.stage });
      return compactJson({
        count: leads.length,
        leads: leads.slice(0, 40).map((lead) => leadFacts(lead, forClient)),
      });
    },
  });

  const createPostDraft = betaZodTool({
    name: 'create_post_draft',
    description:
      'Queue a post draft for human approval. Does NOT publish. Returns a pending action id.',
    inputSchema: z.object({
      content: z.string().min(1).max(10000),
      integrationId: z
        .string()
        .optional()
        .describe('Channel id when known; otherwise first channel is used on approve'),
      scheduledAt: z
        .string()
        .optional()
        .describe('Optional ISO datetime suggestion for scheduling'),
    }),
    run: async (args) => {
      const action = await prisma.socialAiAction.create({
        data: {
          organizationId: scope.organizationId,
          customerId,
          threadId,
          toolName: 'create_post_draft',
          payload: {
            content: args.content,
            integrationId: args.integrationId ?? null,
            scheduledAt: args.scheduledAt ?? null,
          },
          status: 'pending',
        },
      });
      return compactJson({
        queued: true,
        status: 'pending',
        actionId: action.id,
        message: 'Draft queued for approval. It will not publish until a human approves it.',
      });
    },
  });

  const replyToConversation = betaZodTool({
    name: 'reply_to_conversation',
    description:
      'Queue a reply to an inbox conversation for human approval. Does NOT send until approved.',
    inputSchema: z.object({
      conversationId: z.string().describe('Inbox thread id (SocialInboxThread.id)'),
      text: z.string().min(1).max(4000),
    }),
    run: async (args) => {
      const action = await prisma.socialAiAction.create({
        data: {
          organizationId: scope.organizationId,
          customerId,
          threadId,
          toolName: 'reply_to_conversation',
          payload: {
            conversationId: args.conversationId,
            text: args.text,
          },
          status: 'pending',
        },
      });
      return compactJson({
        queued: true,
        status: 'pending',
        actionId: action.id,
        message: 'Reply queued for approval. It will not send until a human approves it.',
      });
    },
  });

  if (ctx.readOnly) {
    return [getAnalytics, listScheduledPosts, listLeads];
  }
  return [getAnalytics, listScheduledPosts, listLeads, createPostDraft, replyToConversation];
}

/**
 * Snapshot of this client’s posts / analytics / leads for grounded Q&A when the
 * Anthropic tool runner is unavailable (OpenAI / Gemini BYO or env keys). `forClient` when a client
 * asks in the portal.
 */
export async function gatherClientAgentContext(
  scope: ClientScope,
  { forClient }: { forClient: boolean }
): Promise<string> {
  const now = new Date();
  // The same 30 days as Home and the Analytics page.
  const window = lastDays(30, await orgTimeZone(scope.organizationId), now);
  const end = new Date(now.getTime() + 30 * DAY_MS);

  const [summary, scheduled, leads] = await Promise.all([
    analyticsService.summary(
      scope.organizationId,
      { startDate: window.fromAt.toISOString(), endDate: window.until.toISOString() },
      scope.customerIds
    ),
    prisma.socialPost.findMany({
      where: {
        ...scopeWhere(scope),
        deletedAt: null,
        parentPostId: null,
        state: 'QUEUE',
        publishDate: { gte: now, lt: end },
      },
      select: {
        content: true,
        publishDate: true,
        integration: { select: { name: true, providerIdentifier: true } },
      },
      orderBy: { publishDate: 'asc' },
      take: 20,
    }),
    inboxService.listLeads(scope, {}),
  ]);

  return compactJson({
    analyticsLast30Days: {
      from: window.fromDay,
      to: window.toDay,
      ...publishingFacts(summary, forClient),
      channels: summary.channels.map((c) => channelFacts(c, forClient)),
      topPosts: summary.posts.slice(0, 8).map((p) => ({
        content: p.content.slice(0, 160),
        publishDate: p.publishDate,
        channel: p.channel.name,
        metrics: p.metrics,
      })),
    },
    upcomingScheduledPosts: scheduled.map((row) => ({
      content: row.content.slice(0, 200),
      publishDate: row.publishDate.toISOString(),
      channel: row.integration.name,
      provider: row.integration.providerIdentifier,
    })),
    leads: leads.slice(0, 40).map((lead) => leadFacts(lead, forClient)),
  });
}

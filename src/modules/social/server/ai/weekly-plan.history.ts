import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import { readClientNotes } from '../../lib/client-notes';
import {
  findPlanEdits,
  mergeRejections,
  rankByChannel,
  type PlanEdit,
  type PlanEdits,
  type Rejection,
  type ResultRanking,
} from './weekly-plan.learning';

export const WEEKLY_PLAN_TAG = 'Weekly plan';
const DAY_MS = 24 * 60 * 60 * 1000;
const RESULT_LOOKBACK_DAYS = 28;
/** A post of yesterday is still collecting likes and would look like one that did badly. */
const RESULT_MIN_AGE_DAYS = 2;
const MAX_RESULT_ROWS = 300;
const FEEDBACK_LOOKBACK_DAYS = 60;
const MAX_PLAN_ROWS = 200;
const MAX_REJECTED_ROWS = 100;
const MAX_AUDIT_ROWS = 100;
const REJECT_ACTIONS = { 'approval.reject': 'agency', 'approval.client_reject': 'client' } as const;

function daysAgo(days: number): Date {
  return new Date(Date.now() - days * DAY_MS);
}

/** `channels` must be those of the client. Stories are left out: they have no likes. */
async function rankChannels(
  channels: readonly { id: string; name: string }[]
): Promise<ResultRanking[] | null> {
  const names = new Map(channels.map((channel) => [channel.id, channel.name]));
  const rows = await prisma.socialExternalPost.findMany({
    where: {
      integrationId: { in: [...names.keys()] },
      type: { not: 'story' },
      publishedAt: { gte: daysAgo(RESULT_LOOKBACK_DAYS), lte: daysAgo(RESULT_MIN_AGE_DAYS) },
    },
    orderBy: { publishedAt: 'desc' },
    take: MAX_RESULT_ROWS,
    select: {
      integrationId: true,
      type: true,
      caption: true,
      likes: true,
      comments: true,
      shares: true,
      saves: true,
      reach: true,
      publishedAt: true,
    },
  });
  if (rows.length === 0) return null;
  return rankByChannel(
    rows.map((row) => ({ ...row, channelName: names.get(row.integrationId) ?? 'channel' }))
  );
}

/**
 * An edit replaces the rows of a post and keeps the old ones as deleted rows with the same `group`,
 * so the oldest row of a group is what the AI wrote.
 */
async function loadPlanEdits(
  organizationId: string,
  customerId: string
): Promise<PlanEdits<PlanEdit>> {
  const since = daysAgo(FEEDBACK_LOOKBACK_DAYS);
  const ownPosts = { organizationId, customerId, parentPostId: null };
  // The drafts of a campaign theme are plan posts too; they carry the theme's tag.
  const themes = await prisma.socialCampaignTheme.findMany({
    where: { organizationId, customerId, tagId: { not: null } },
    select: { tagId: true },
  });
  const themeTagIds = themes.flatMap((theme) => theme.tagId ?? []);
  const planRows = await prisma.socialPost.findMany({
    where: {
      ...ownPosts,
      creationMethod: 'AI',
      createdAt: { gte: since },
      tags: {
        some: { OR: [{ tag: { name: WEEKLY_PLAN_TAG } }, { tagId: { in: themeTagIds } }] },
      },
    },
    select: { id: true, group: true },
    orderBy: { createdAt: 'desc' },
    take: MAX_PLAN_ROWS,
  });
  if (planRows.length === 0) return { finished: 0, edits: [] };

  // Again by group, because the tag may have been taken off in an edit.
  const versions = await prisma.socialPost.findMany({
    where: { ...ownPosts, group: { in: [...new Set(planRows.map((row) => row.group))] } },
    select: {
      id: true,
      group: true,
      integrationId: true,
      content: true,
      state: true,
      approvalStep: true,
      createdAt: true,
      deletedAt: true,
    },
  });
  return findPlanEdits(versions, new Set(planRows.map((row) => row.id)), since);
}

function auditReason(metadata: unknown, customerId: string): string | null {
  if (!metadata || typeof metadata !== 'object') return null;
  const data = metadata as { customerId?: unknown; reason?: unknown };
  return data.customerId === customerId && typeof data.reason === 'string' ? data.reason : null;
}

/**
 * From the audit log, plus the posts that are rejected now: a rejection in the client portal is
 * not always in the log. `mergeRejections` counts one that is in both only once.
 */
async function loadRejections(organizationId: string, customerId: string): Promise<Rejection[]> {
  const since = daysAgo(FEEDBACK_LOOKBACK_DAYS);
  const [auditRows, posts] = await Promise.all([
    prisma.auditLog.findMany({
      where: {
        organizationId,
        createdAt: { gte: since },
        action: { in: Object.keys(REJECT_ACTIONS) },
        metadata: { path: '$.customerId', equals: customerId },
      },
      select: { action: true, targetId: true, metadata: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
      take: MAX_AUDIT_ROWS,
    }),
    prisma.socialPost.findMany({
      where: {
        organizationId,
        customerId,
        deletedAt: null,
        parentPostId: null,
        approvalStep: 'REJECTED',
        error: { not: null },
        updatedAt: { gte: since },
      },
      select: { group: true, error: true, settings: true, updatedAt: true },
      orderBy: { updatedAt: 'desc' },
      take: MAX_REJECTED_ROWS,
    }),
  ]);

  const logged = auditRows.flatMap((row): Rejection[] => {
    const reason = auditReason(row.metadata, customerId);
    const by = REJECT_ACTIONS[row.action as keyof typeof REJECT_ACTIONS];
    return reason && by ? [{ group: row.targetId ?? '', by, reason, at: row.createdAt }] : [];
  });
  const stored = posts.flatMap((post): Rejection[] => {
    if (!post.error) return [];
    // The portal also keeps the client's reason as a note, with the time.
    const note = readClientNotes(post.settings).findLast((item) => item.text === post.error);
    const notedAt = note ? new Date(note.at) : null;
    return [
      {
        group: post.group,
        by: note ? 'client' : 'agency',
        reason: post.error,
        at: notedAt && !Number.isNaN(notedAt.getTime()) ? notedAt : post.updatedAt,
      },
    ];
  });
  return mergeRejections(logged, stored);
}

/** Learning is a bonus: when one part cannot be read, the plan is made without it. */
async function orElse<T>(what: string, loading: Promise<T>, fallback: T): Promise<T> {
  try {
    return await loading;
  } catch (error) {
    console.error(`[weekly-plan] could not load ${what}`, error);
    return fallback;
  }
}

/** Null when the client has no synced posts at all, or when they cannot be read. */
export function loadResults(
  channels: readonly { id: string; name: string }[]
): Promise<ResultRanking[] | null> {
  return orElse('results', rankChannels(channels), null);
}

/** The part of `PlanHistory` that comes from people. */
export interface PlanFeedback {
  edits: PlanEdits<PlanEdit>;
  rejections: Rejection[];
}

export async function loadFeedback(
  organizationId: string,
  customerId: string
): Promise<PlanFeedback> {
  const [edits, rejections] = await Promise.all([
    orElse('edits', loadPlanEdits(organizationId, customerId), { finished: 0, edits: [] }),
    orElse('rejections', loadRejections(organizationId, customerId), []),
  ]);
  return { edits, rejections };
}

import 'server-only';
import { createHash } from 'node:crypto';
import type { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';

import { isOnHold } from '../../config/hold';
import { postTitle } from '../../lib/post-title';
import { splitHashtags } from '../../lib/post-helper';
import type { MadePost } from '../../types/ai-team';
import type { PostMedia } from '../../types/post';
import { brandInstructions } from '../ai/claude.client';
import { textKey } from '../ai/post-helper.service';
import { loadPublishedCaptions } from '../ai/weekly-plan.context';
import { integrationRegistry } from '../integrations/core/integration.registry';
import type { ReviewSubject } from './review.prompt';
import type { TextChecks } from './make.prompt';
import type { TeamTenant } from './team-jobs';

const POST_SELECT = {
  group: true,
  content: true,
  description: true,
  media: true,
  publishDate: true,
  state: true,
  approvalStep: true,
  integration: { select: { name: true, providerIdentifier: true } },
} satisfies Prisma.SocialPostSelect;
type Row = Prisma.SocialPostGetPayload<{ select: typeof POST_SELECT }>;

/** One post of the calendar, from the rows of its channels. */
export interface TeamPost {
  group: string;
  title: string;
  content: string;
  brief: string | null;
  media: PostMedia[];
  publishDate: Date;
  state: Row['state'];
  approvalStep: Row['approvalStep'];
  channels: string[];
  maxLength: number | null;
  /** Why the team may not change it. */
  locked: string | null;
}

function lockedReason(rows: readonly Row[], isShared: boolean, now: Date): string | null {
  const states = new Set(rows.map((row) => row.state));
  if (states.has('PUBLISHED')) return 'It is published.';
  if (states.has('QUEUE')) return 'It is scheduled, so it stays as it is.';
  if (states.has('ERROR')) return 'Publishing failed. Open it on the calendar.';
  const step = rows[0].approvalStep;
  if (step === 'CLIENT') return 'It is with the client now.';
  if (step === 'APPROVED') return 'It is approved, so it stays as it is.';
  if (isShared) return 'It also goes to channels of another client.';
  if (rows.some((row) => isOnHold(row.content))) return 'Finish the [HOLD] part first.';
  if (rows[0].publishDate < now) return 'Its date is over. Pick a new date first.';
  return null;
}

function toPost(rows: readonly Row[], isShared: boolean, now: Date): TeamPost {
  const [first] = rows;
  const providers = rows.map((row) => integrationRegistry.get(row.integration.providerIdentifier));
  const limits = providers.flatMap((provider) => (provider ? [provider.maxLength()] : []));
  return {
    group: first.group,
    title: postTitle(first.content) ?? 'Post without text',
    content: first.content,
    brief: rows.find((row) => row.description)?.description ?? null,
    media: Array.isArray(first.media) ? (first.media as unknown as PostMedia[]) : [],
    publishDate: first.publishDate,
    state: first.state,
    approvalStep: first.approvalStep,
    channels: [
      ...new Set(
        rows.map((row, index) => providers[index]?.name ?? row.integration.providerIdentifier)
      ),
    ],
    maxLength: limits.length ? Math.min(...limits) : null,
    locked: lockedReason(rows, isShared, now),
  };
}

/** Posts of this client only, in the order of the calendar. */
export async function loadTeamPosts(
  { organizationId, customerId }: TeamTenant,
  where: Prisma.SocialPostWhereInput
): Promise<TeamPost[]> {
  const now = new Date();
  const rows = await prisma.socialPost.findMany({
    where: { ...where, organizationId, customerId, deletedAt: null, parentPostId: null },
    select: POST_SELECT,
    orderBy: [{ publishDate: 'asc' }, { createdAt: 'asc' }],
    take: 500,
  });
  const byGroup = new Map<string, Row[]>();
  for (const row of rows) byGroup.set(row.group, [...(byGroup.get(row.group) ?? []), row]);
  if (byGroup.size === 0) return [];
  const shared = await prisma.socialPost.findMany({
    where: {
      organizationId,
      group: { in: [...byGroup.keys()] },
      deletedAt: null,
      OR: [{ customerId: null }, { customerId: { not: customerId } }],
    },
    select: { group: true },
    distinct: ['group'],
  });
  const sharedGroups = new Set(shared.map((row) => row.group));
  return [...byGroup.values()].map((group) => toPost(group, sharedGroups.has(group[0].group), now));
}

/** Changes when anything changes that a client would see. */
export function subjectKey(subject: ReviewSubject, media: readonly PostMedia[]): string {
  const { made } = subject;
  return createHash('sha256')
    .update(
      JSON.stringify([
        subject.caption.trim(),
        subject.hashtags,
        made ? [made.slides, made.reel] : media.map((item) => item.id),
      ])
    )
    .digest('hex')
    .slice(0, 12);
}

/** What the reviewer looks at: what the maker made, unless the post was changed after that. */
export function reviewSubject(post: TeamPost, made: MadePost | null): ReviewSubject {
  if (made) {
    return { caption: made.caption, hashtags: made.hashtags, made, pictures: 0 };
  }
  const { text, tags } = splitHashtags(post.content.trim());
  return {
    caption: text,
    hashtags: tags.split(/\s+/).filter(Boolean),
    made: null,
    pictures: post.media.filter((item) => item.type === 'image').length,
  };
}

/** The made version, when it still belongs to the text on the calendar. */
export function currentMade(
  post: TeamPost,
  job: { status: string; textKey: string | null; output: Prisma.JsonValue } | null | undefined
): MadePost | null {
  if (!job?.output || !['READY', 'ACCEPTED'].includes(job.status)) return null;
  if (job.status === 'ACCEPTED' && job.textKey !== textKey(post.content)) return null;
  return job.output as unknown as MadePost;
}

export async function loadChecks(
  { organizationId, customerId }: TeamTenant,
  facts: readonly (string | null)[]
): Promise<TextChecks> {
  const { text, avoid } = await brandInstructions({ organizationId, customerIds: [customerId] });
  return { avoid, known: [text, ...facts].filter(Boolean).join('\n') };
}

export async function loadRecentCaptions({ organizationId, customerId }: TeamTenant) {
  const channels = await prisma.socialIntegration.findMany({
    where: { organizationId, customerId, deletedAt: null },
    select: { id: true },
  });
  return loadPublishedCaptions(
    organizationId,
    customerId,
    channels.map((channel) => channel.id)
  );
}

/** Pictures the AI looks at in one review; more would only cost more. */
export const REVIEW_MAX_PICTURES = 6;

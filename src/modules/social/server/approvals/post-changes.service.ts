import 'server-only';
import type { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { scopeWhere, type ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import {
  describeChannelOptions,
  optionsForProvider,
  readChannelOptions,
} from '../../config/channel-options';
import { lastChangeRequest, readClientNotes, type ClientNote } from '../../lib/client-notes';
import { comparePostVersions, hasChanges, type PostVersionView } from '../../lib/post-changes';
import { readPostMedia } from '../../lib/post-media';
import type { PortalPostContent } from '../../types/portal-content';
import type { PostChanges } from '../../types/post-changes';
import { REJECTED_WITHOUT_REASON } from '../portal/portal-post-visibility';

/*
 * An edit replaces the rows of a post and soft-deletes the old ones, all at one moment. So the old
 * versions are still there, among the agency's own drafts. Only a version that the client really
 * had may ever be shown again.
 */

interface Tenant {
  organizationId: string;
  customerId: string;
}

const rowSelect = {
  id: true,
  group: true,
  customerId: true,
  integrationId: true,
  parentPostId: true,
  publishDate: true,
  content: true,
  firstComment: true,
  media: true,
  settings: true,
  approvalStep: true,
  error: true,
  createdAt: true,
  updatedAt: true,
  deletedAt: true,
  integration: { select: { name: true, providerIdentifier: true } },
} satisfies Prisma.SocialPostSelect;

type Row = Prisma.SocialPostGetPayload<{ select: typeof rowSelect }>;

/** One edit takes far less. */
const SAME_MOMENT_MS = 10_000;

/**
 * Moving a channel to another client moves its old rows as well. Rows that were written to after
 * they were replaced may be another client's version, so they are left out.
 */
function untouchedSince({ updatedAt, deletedAt }: Row): boolean {
  return updatedAt.getTime() - deletedAt!.getTime() < SAME_MOMENT_MS;
}

function contentOf({ content, media }: Row): PortalPostContent {
  return { text: content.trim(), media: readPostMedia(media) };
}

/** Text, files, comments, channels, their extra fields and time. Nothing else of a row may leave this file. */
function toView(rows: readonly Row[], date?: string): PostVersionView {
  const nextOf = new Map(
    rows.flatMap((row) => (row.parentPostId ? [[row.parentPostId, row] as const] : []))
  );
  const roots = rows.filter((row) => !row.parentPostId);
  return {
    date: date ?? roots[0]!.publishDate.toISOString(),
    channels: roots.map((root) => {
      const comments: PortalPostContent[] = [];
      if (root.firstComment?.trim()) comments.push({ text: root.firstComment.trim(), media: [] });
      for (let next = nextOf.get(root.id); next; next = nextOf.get(next.id)) {
        comments.push(contentOf(next));
      }
      return {
        ...contentOf(root),
        id: root.integrationId,
        provider: root.integration.providerIdentifier,
        name: root.integration.name,
        comments,
        details: describeChannelOptions(
          optionsForProvider(readChannelOptions(root.settings), root.integration.providerIdentifier)
        ),
      };
    }),
  };
}

const notesOf = (rows: readonly Row[]) => rows.flatMap((row) => readClientNotes(row.settings));

/** The client's own words when they sent this version back; undefined when they did not. */
function clientReason(rows: readonly Row[]): string | undefined {
  const reason = rows.find((row) => row.approvalStep === 'REJECTED')?.error?.trim();
  if (!reason) return undefined;
  // The agency can reject too, with a reason that is for the team only.
  const own =
    reason === REJECTED_WITHOUT_REASON || notesOf(rows).some((note) => note.text.trim() === reason);
  return own ? reason : undefined;
}

interface Approval {
  group: string | null;
  at: Date;
}

function wasSent(rows: readonly Row[], approvals: readonly Approval[]): boolean {
  const { approvalStep, group, createdAt, deletedAt } = rows[0]!;
  if (approvalStep === 'CLIENT') return true;
  if (approvalStep === 'REJECTED') return clientReason(rows) !== undefined;
  // The agency's own yes looks the same on the row, so the client's has to be in the log.
  return approvals.some(
    (approval) => approval.group === group && approval.at >= createdAt && approval.at <= deletedAt!
  );
}

/** When the client approved, per post. */
async function clientApprovals(tenant: Tenant, rows: readonly Row[]): Promise<Approval[]> {
  const approved = rows.filter((row) => row.approvalStep === 'APPROVED');
  if (approved.length === 0) return [];
  const logs = await prisma.auditLog.findMany({
    where: {
      organizationId: tenant.organizationId,
      action: 'approval.client_approve',
      targetType: 'post_group',
      targetId: { in: [...new Set(approved.map((row) => row.group))] },
      // A yes is never older than its version. The log grows forever and its only index is on the
      // time, so without this every look at the calendar would read all of it.
      createdAt: { gte: new Date(Math.min(...approved.map((row) => row.createdAt.getTime()))) },
    },
    select: { targetId: true, createdAt: true, metadata: true },
  });
  return logs
    .filter(
      (log) => (log.metadata as { customerId?: unknown } | null)?.customerId === tenant.customerId
    )
    .map((log) => ({ group: log.targetId, at: log.createdAt }));
}

function changesOf(live: Row[], versions: Row[][]): PostChanges | null {
  const asked: ClientNote | null = lastChangeRequest(notesOf(live));
  const now = toView(live);
  if (asked) {
    const sentBack = versions.find((rows) => clientReason(rows) === asked.text.trim());
    // Without old rows only the date was moved, or nothing: that does not make new rows.
    return comparePostVersions(toView(sentBack ?? live, asked.plannedFor), now, asked);
  }
  for (const rows of versions) {
    const changes = comparePostVersions(toView(rows), now, null);
    if (hasChanges(changes)) return changes;
  }
  return null;
}

async function loadChanges(
  tenant: Tenant,
  groups: readonly string[],
  now: Prisma.SocialPostWhereInput = {}
): Promise<Map<string, PostChanges>> {
  if (groups.length === 0) return new Map();
  const where = {
    organizationId: tenant.organizationId,
    customerId: tenant.customerId,
    group: { in: [...groups] },
  };
  const [live, replaced] = await Promise.all([
    prisma.socialPost.findMany({
      where: { ...where, ...now, deletedAt: null },
      orderBy: { createdAt: 'asc' },
      select: rowSelect,
    }),
    prisma.socialPost.findMany({
      where: {
        ...where,
        deletedAt: { not: null },
        approvalStep: { in: ['CLIENT', 'REJECTED', 'APPROVED'] },
      },
      orderBy: { deletedAt: 'desc' },
      select: rowSelect,
    }),
  ]);
  const old = replaced.filter(untouchedSince);
  const approvals = await clientApprovals(tenant, old);

  return new Map(
    [...new Set(groups)].flatMap((group) => {
      const current = live.filter((row) => row.group === group);
      if (!current.some((row) => !row.parentPostId)) return [];
      const versions = new Map<number, Row[]>();
      for (const row of old.filter((entry) => entry.group === group)) {
        const moment = row.deletedAt!.getTime();
        versions.set(moment, [...(versions.get(moment) ?? []), row]);
      }
      const sent = [...versions.values()].filter(
        (rows) => rows.some((row) => !row.parentPostId) && wasSent(rows, approvals)
      );
      const changes = changesOf(current, sent);
      return changes ? [[group, changes] as const] : [];
    })
  );
}

export const postChangesService = {
  /** For the portal: only posts that wait for this client, as they stand in front of them. */
  forClient(tenant: Tenant, groups: readonly string[]): Promise<Map<string, PostChanges>> {
    return loadChanges(tenant, groups, { state: 'DRAFT', approvalStep: 'CLIENT' });
  },

  /**
   * For the team: this post now against the version the client had. Null when the client never had
   * another version, or still has to get the change they asked for.
   */
  async forTeam(scope: ClientScope, group: string): Promise<PostChanges | null> {
    const rows = await prisma.socialPost.findMany({
      where: { ...scopeWhere(scope), group, deletedAt: null, parentPostId: null },
      select: { customerId: true, approvalStep: true },
    });
    if (rows.length === 0) throw new HttpError(404, 'Post not found');
    for (const { customerId, approvalStep } of rows) {
      if (!customerId || approvalStep === 'REJECTED') continue;
      const tenant = { organizationId: scope.organizationId, customerId };
      const changes = (await loadChanges(tenant, [group])).get(group);
      if (changes) return changes;
    }
    return null;
  },
};

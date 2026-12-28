import 'server-only';
import type { Prisma } from '@/generated/prisma/client';
import { resolveTimeZone, zonedDayRange } from '@/shared/lib/metric-window';
import { prisma } from '@/shared/lib/prisma';
import {
  describeChannelOptions,
  optionsForProvider,
  readChannelOptions,
} from '../../config/channel-options';
import { noteWithSlide } from '../../lib/client-notes';
import { dayIn, isMonth, monthOf, monthWeeks } from '../../lib/portal-calendar';
import { readPostMedia } from '../../lib/post-media';
import { postLink } from '../../lib/safe-url';
import type {
  PortalContentDto,
  PortalPostChannel,
  PortalPostContent,
  PortalPostItem,
} from '../../types/portal-content';
import type { PortalSession } from '../approvals/approval.service';
import { postChangesService } from '../approvals/post-changes.service';
import { postVersion } from '../approvals/post-version';
import { CLIENT_VISIBLE_POSTS, clientView, groupsApprovedByClient } from './portal-post-visibility';

type Tenant = Pick<PortalSession, 'organizationId' | 'customerId'>;

/** One row per channel and follow-up post, so well above what a client has in six weeks. */
const MAX_ROWS = 1000;
/** A post can go live a little before or after midnight of the day it was planned for. */
const PUBLISH_DRIFT_MS = 2 * 24 * 60 * 60 * 1000;

const postSelect = {
  id: true,
  group: true,
  integrationId: true,
  parentPostId: true,
  state: true,
  approvalStep: true,
  publishDate: true,
  content: true,
  firstComment: true,
  media: true,
  settings: true,
  error: true,
  releaseUrl: true,
  createdAt: true,
  integration: {
    select: { name: true, username: true, picture: true, providerIdentifier: true },
  },
} satisfies Prisma.SocialPostSelect;

type PostRow = Prisma.SocialPostGetPayload<{ select: typeof postSelect }>;

function contentOf(row: Pick<PostRow, 'content' | 'media'>): PortalPostContent {
  return { text: row.content.trim(), media: readPostMedia(row.media) };
}

/** Every item of a thread points at the one before it. */
function commentsOf(root: PostRow, nextOf: Map<string, PostRow>): PortalPostContent[] {
  const comments: PortalPostContent[] = [];
  if (root.firstComment?.trim()) comments.push({ text: root.firstComment.trim(), media: [] });
  for (let next = nextOf.get(root.id); next; next = nextOf.get(next.id)) {
    comments.push(contentOf(next));
  }
  return comments;
}

/** One item per post. Channels in different states (one live, one not yet) become separate items. */
function toItems(rows: PostRow[], approved: ReadonlySet<string>): PortalPostItem[] {
  const nextOf = new Map(
    rows.flatMap((row) => (row.parentPostId ? [[row.parentPostId, row]] : []))
  );
  // The same rows the client's yes is about.
  const versionOf = (group: string) =>
    postVersion(
      rows.filter(
        (row) => row.group === group && row.state === 'DRAFT' && row.approvalStep === 'CLIENT'
      )
    );
  const items = new Map<string, PortalPostItem>();
  for (const { post, state, notes, change, working } of clientView(rows, approved)) {
    if (post.parentPostId) continue;
    const content = working ? { text: '', media: [] } : contentOf(post);
    const provider = post.integration.providerIdentifier;
    const details = working
      ? []
      : describeChannelOptions(optionsForProvider(readChannelOptions(post.settings), provider));
    const permalink = state === 'published' ? postLink(post.releaseUrl) : null;
    const channel: PortalPostChannel = {
      ...content,
      name: post.integration.name,
      username: post.integration.username,
      provider,
      picture: post.integration.picture,
      comments: working ? [] : commentsOf(post, nextOf),
      ...(details.length > 0 ? { details } : {}),
      ...(permalink ? { permalink } : {}),
    };
    const id = `${post.group}:${state}`;
    const item = items.get(id);
    if (item) {
      item.channels.push(channel);
      continue;
    }
    items.set(id, {
      id,
      group: post.group,
      date: post.publishDate.toISOString(),
      state,
      channels: [channel],
      text: channel.text,
      media: channel.media,
      notes,
      ...(change ? { reason: noteWithSlide(change.text, change.slide), decidedAt: change.at } : {}),
      ...(working ? { working } : {}),
      ...(state === 'needs_you' ? { version: versionOf(post.group) } : {}),
    });
  }
  return [...items.values()];
}

function loadPosts(tenant: Tenant, where: Prisma.SocialPostWhereInput): Promise<PostRow[]> {
  return prisma.socialPost.findMany({
    where: {
      organizationId: tenant.organizationId,
      customerId: tenant.customerId,
      deletedAt: null,
      ...where,
    },
    orderBy: [{ publishDate: 'asc' }, { createdAt: 'asc' }],
    take: MAX_ROWS,
    select: postSelect,
  });
}

/** Posts the sync found on the client's channels, without those that were published from here. */
async function loadExternal(
  tenant: Tenant,
  range: { gte: Date; lt: Date }
): Promise<PortalPostItem[]> {
  const channels = await prisma.socialIntegration.findMany({
    where: {
      organizationId: tenant.organizationId,
      customerId: tenant.customerId,
      deletedAt: null,
    },
    select: { id: true, name: true, username: true, picture: true, providerIdentifier: true },
  });
  if (channels.length === 0) return [];

  const external = await prisma.socialExternalPost.findMany({
    where: { integrationId: { in: channels.map((row) => row.id) }, publishedAt: range },
    orderBy: { publishedAt: 'asc' },
    take: MAX_ROWS,
    select: {
      id: true,
      integrationId: true,
      externalId: true,
      caption: true,
      permalink: true,
      thumbnailUrl: true,
      publishedAt: true,
    },
  });
  if (external.length === 0) return [];

  const own = await prisma.socialPost.findMany({
    where: {
      organizationId: tenant.organizationId,
      customerId: tenant.customerId,
      deletedAt: null,
      state: 'PUBLISHED',
      releaseId: { not: null },
      OR: [
        { releaseId: { in: external.map((row) => row.externalId) } },
        {
          publishDate: {
            gte: new Date(range.gte.getTime() - PUBLISH_DRIFT_MS),
            lt: new Date(range.lt.getTime() + PUBLISH_DRIFT_MS),
          },
        },
      ],
    },
    select: { integrationId: true, releaseId: true },
  });
  const released = new Set(own.map((row) => `${row.integrationId}:${row.releaseId}`));
  const channelById = new Map(channels.map((row) => [row.id, row]));

  return external.flatMap((row): PortalPostItem[] => {
    // Facebook gives a video's own id when we publish and the id of its post when we sync: there
    // the video id is only in the link.
    const ids = [row.externalId, ...(row.permalink?.split(/[/?&=]/) ?? [])];
    const channel = channelById.get(row.integrationId);
    if (!channel || ids.some((id) => released.has(`${row.integrationId}:${id}`))) return [];
    const permalink = postLink(row.permalink);
    const content: PortalPostContent = {
      text: row.caption?.trim() ?? '',
      media: readPostMedia([{ url: row.thumbnailUrl, type: 'image' }]),
    };
    return [
      {
        ...content,
        id: `live:${row.id}`,
        group: null,
        date: row.publishedAt.toISOString(),
        state: 'published',
        notes: [],
        channels: [
          {
            ...content,
            name: channel.name,
            username: channel.username,
            provider: channel.providerIdentifier,
            picture: channel.picture,
            comments: [],
            ...(permalink ? { permalink } : {}),
          },
        ],
      },
    ];
  });
}

export const portalContentService = {
  /** The workspace's time zone: every time a client reads is in it. */
  async timeZone(organizationId: string): Promise<string> {
    const organization = await prisma.organization.findUnique({
      where: { id: organizationId },
      select: { timeZone: true },
    });
    return resolveTimeZone(organization?.timeZone);
  },

  /**
   * The client's calendar for one month, cut in the workspace's time zone. `openWaiting`: without
   * a month, the one of the next post that waits for them.
   */
  async get(
    tenant: Tenant,
    monthInput?: string | null,
    openWaiting = false
  ): Promise<PortalContentDto> {
    const [timeZone, waiting] = await Promise.all([
      this.timeZone(tenant.organizationId),
      loadPosts(tenant, { state: 'DRAFT', approvalStep: 'CLIENT' }),
    ]);
    const now = new Date().toISOString();
    const today = dayIn(timeZone, now);
    const next = openWaiting
      ? waiting.find((row) => row.publishDate.toISOString() > now)?.publishDate
      : undefined;
    const month = isMonth(monthInput) ? monthInput : monthOf(next ? dayIn(timeZone, next) : today);
    const days = monthWeeks(month).flat();
    const range = zonedDayRange(days[0]!, days.at(-1)!, timeZone);

    const [planned, external] = await Promise.all([
      loadPosts(tenant, { ...CLIENT_VISIBLE_POSTS, publishDate: range }),
      loadExternal(tenant, range),
    ]);

    const approved = await groupsApprovedByClient(tenant, planned);
    const needsYou = toItems(waiting, approved);
    const changes = await postChangesService.forClient(
      tenant,
      needsYou.flatMap((item) => item.group ?? [])
    );
    const withChanges = (item: PortalPostItem): PortalPostItem => {
      const change = item.state === 'needs_you' && item.group ? changes.get(item.group) : undefined;
      return change ? { ...item, changes: change } : item;
    };

    return {
      month,
      now,
      today,
      timeZone,
      items: [...toItems(planned, approved).map(withChanges), ...external].sort((a, b) =>
        a.date.localeCompare(b.date)
      ),
      needsYou: needsYou.map(withChanges),
    };
  },
};

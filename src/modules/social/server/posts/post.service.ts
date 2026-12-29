import 'server-only';
import { randomUUID } from 'node:crypto';
import type {
  Prisma,
  SocialApprovalStep,
  SocialCreationMethod,
  SocialPostState,
} from '@/generated/prisma/client';
import { HttpError } from '@/shared/server/http-error';
import { logAudit } from '@/shared/server/audit.service';
import type { ClientScope } from '@/shared/server/client-scope';
import { organizationScope } from '@/shared/server/client-scope';
import { CALENDAR_MAX_RANGE_DAYS } from '../../config/calendar';
import {
  channelOptionMediaIds,
  optionsForProvider,
  readChannelOptions,
  withoutLostTags,
  type ChannelOptions,
} from '../../config/channel-options';
import { POST_CONTENT_MAX_LENGTH, POSTS_PAGE_SIZE } from '../../config/posts';
import { hasHold, HOLD_MESSAGE } from '../../config/hold';
import { threadPublishProblem } from '../../config/publish-rules';
import { readClientNotes, type ClientNote } from '../../lib/client-notes';
import { withPostFormat } from '../../lib/post-media';
import type {
  PostChannel,
  PostGroup,
  PostListItem,
  PostListPage,
  PostMedia,
  PostState,
  PostThreadItem,
} from '../../types/post';
import type { TagItem } from '../../types/settings';
import {
  alertClient,
  approvingClientOf,
  assertActiveLogin,
  findApprovingClients,
  hasActiveLogin,
  waitsForClientApproval,
} from '../approvals/client-approval';
import { integrationRegistry } from '../integrations/core/integration.registry';
import { integrationRepository } from '../integrations/integration.repository';
import { ownPageId } from '../integrations/providers/meta/instagram-options';
import { mediaRepository } from '../media/media.repository';
import { thumbnailProblem } from '../media/thumbnail';
import { publishQueue } from '../publishing/publish.queue';
import { tagRepository } from '../tags/tag.repository';
import { toTagItem } from '../tags/tag.service';
import { contentKey, stepAfterDraftEdit, type DraftThread } from './draft-approval';
import { postRepository, type CreateGroupData, type PostVersion } from './post.repository';
import type {
  CalendarQuery,
  ListPostsQuery,
  ReschedulePostBody,
  SavePostBody,
} from './post.schema';
import { recurrenceService } from './recurrence.service';

// Small tolerance so a post scheduled for "right now" is not rejected by clock drift.
const PAST_DATE_TOLERANCE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const FREE_SLOT_SEARCH_DAYS = 30;
const DEFAULT_POSTING_TIMES = [120, 400, 700];

function readPostingTimes(value: Prisma.JsonValue): number[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((entry) => {
    const time = (entry as { time?: unknown } | null)?.time;
    return typeof time === 'number' && time >= 0 && time < 24 * 60 ? [time] : [];
  });
}

type PostRow = Awaited<ReturnType<typeof postRepository.findGroup>>[number];

function toPostState(state: SocialPostState): PostState {
  return state.toLowerCase() as PostState;
}

function toChannel(integration: PostRow['integration']): PostChannel {
  return {
    id: integration.id,
    name: integration.name,
    picture: integration.picture,
    providerIdentifier: integration.providerIdentifier,
    providerName:
      integrationRegistry.get(integration.providerIdentifier)?.name ??
      integration.providerIdentifier,
  };
}

function toTags(row: PostRow): TagItem[] {
  return row.tags.map(({ tag }) => toTagItem(tag));
}

export function readMedia(value: Prisma.JsonValue): PostMedia[] {
  return Array.isArray(value) ? (value as unknown as PostMedia[]) : [];
}

/** A note is stored on one row, but it is about the whole post. Pass rows of one client. */
function groupClientNotes(rows: { settings: Prisma.JsonValue }[]): ClientNote[] {
  return rows
    .flatMap((row) => readClientNotes(row.settings))
    .sort((a, b) => a.at.localeCompare(b.at));
}

/** The stored notes per client, with who wrote them, so that an edit does not lose them. */
function keepClientNotes(rows: PostRow[]): Map<string, Prisma.InputJsonValue[]> {
  const kept = new Map<string, Prisma.InputJsonValue[]>();
  for (const { customerId, settings } of rows) {
    const notes = (settings as { clientNotes?: unknown } | null)?.clientNotes;
    if (!customerId || !Array.isArray(notes) || notes.length === 0) continue;
    kept.set(customerId, [...(kept.get(customerId) ?? []), ...(notes as Prisma.InputJsonValue[])]);
  }
  return kept;
}

/**
 * What else is stored on the first post of each channel, so that an edit does not lose it. Notes and
 * options are saved on their own. The planned date of a series only counts while the post stays on
 * its date: somebody who picks a new one also moves the series.
 */
function keepOtherSettings(
  rows: PostRow[],
  publishDate: Date
): Map<string, Record<string, Prisma.InputJsonValue>> {
  const minute = (date: Date) => Math.floor(date.getTime() / 60_000);
  const kept = new Map<string, Record<string, Prisma.InputJsonValue>>();
  for (const { integrationId, parentPostId, settings, publishDate: before } of rows) {
    if (parentPostId || !settings || typeof settings !== 'object' || Array.isArray(settings)) {
      continue;
    }
    const dropped = new Set(['clientNotes', 'options']);
    if (minute(before) !== minute(publishDate)) dropped.add('seriesDate');
    const others = Object.entries(settings).filter(([key]) => !dropped.has(key));
    if (others.length > 0) {
      kept.set(integrationId, Object.fromEntries(others) as Record<string, Prisma.InputJsonValue>);
    }
  }
  return kept;
}

/**
 * Nobody has to be asked again as long as the post stays the same: it was scheduled with the
 * client's yes, or before they started to approve posts. A failed post was scheduled once too.
 */
function isAgreed(rows: PostRow[]): boolean {
  return rows.every(
    (row) =>
      (row.state === 'QUEUE' || row.state === 'ERROR') &&
      !waitsForClientApproval(row, row.customer?.clientApprovalSince)
  );
}

function toThreadItem(row: PostRow): PostThreadItem {
  return { content: row.content, media: withPostFormat(readMedia(row.media)), delay: row.delay };
}

// Rebuilds each channel's thread by walking the parent -> child chain.
function toPostGroup(
  group: string,
  rows: PostRow[],
  recurrence: Awaited<ReturnType<typeof recurrenceService.getForGroup>>
): PostGroup {
  const childByParent = new Map(
    rows.filter((row) => row.parentPostId).map((row) => [row.parentPostId, row])
  );
  const roots = rows.filter((row) => !row.parentPostId);

  return {
    group,
    state: toPostState(roots[0].state),
    approvalStep: roots[0].approvalStep,
    agreed: isAgreed(rows),
    publishDate: roots[0].publishDate.toISOString(),
    tags: toTags(roots[0]),
    recurrence,
    clientNotes: groupClientNotes(rows),
    posts: roots.map((root) => {
      const values: PostThreadItem[] = [];
      for (let row: PostRow | undefined = root; row; row = childByParent.get(row.id)) {
        values.push(toThreadItem(row));
      }
      const options = readChannelOptions(root.settings);
      return {
        channel: toChannel(root.integration),
        firstComment: root.firstComment,
        values,
        ...(options ? { options } : {}),
      };
    }),
  };
}

interface BuiltGroup {
  data: CreateGroupData;
  /** Owners of the channels, null for a channel without a client. */
  customerIds: (string | null)[];
  /** Why a channel would refuse this post; only set when the rules were not enforced. */
  problem: string | null;
}

async function buildGroupData(
  scope: ClientScope,
  group: string,
  body: SavePostBody,
  creationMethod: SocialCreationMethod,
  // Off for RSS posts: nobody is there to read the message, and one channel that needs a
  // picture must not stop the others. That channel fails with the same reason later.
  {
    checkRules = true,
    before = [],
  }: {
    checkRules?: boolean;
    /** The post as it was, when it is edited. */
    before?: DraftThread[];
  } = {}
): Promise<BuiltGroup> {
  const organizationId = scope.organizationId;
  const isDraft = body.type === 'draft';
  const publishDate = body.type === 'now' ? new Date() : new Date(body.date);

  if (body.type === 'schedule' && publishDate.getTime() < Date.now() - PAST_DATE_TOLERANCE_MS) {
    throw new HttpError(400, 'Pick a date and time in the future');
  }

  const integrationIds = body.posts.map((post) => post.integrationId);
  const integrations = await integrationRepository.findManyByIds(organizationId, integrationIds);
  assertChannelsInScope(scope, integrations);
  const integrationById = new Map(integrations.map((integration) => [integration.id, integration]));

  const optionsBefore = new Map(before.map((thread) => [thread.integrationId, thread.options]));
  const mediaBefore = new Map(
    before.map((thread) => [
      thread.integrationId,
      new Map(thread.values.flatMap(({ media }) => media.map((item) => [item.id, item]))),
    ])
  );
  const optionsById = new Map(
    integrations.flatMap(({ id, name, providerIdentifier, additionalSettings }) => {
      const post = body.posts.find((entry) => entry.integrationId === id);
      const sent = post?.options === undefined ? optionsBefore.get(id) : post.options;
      const options = optionsForProvider(
        withoutLostTags(sent, post?.values[0]?.mediaIds ?? []),
        providerIdentifier
      );
      // Instagram takes any Page here; the only one this channel can speak for is its own.
      const locationId = options?.instagram?.locationId;
      if (locationId && locationId !== ownPageId(additionalSettings)) {
        throw new HttpError(
          400,
          `${name}: the location is not the one of the connected Facebook Page. Remove it and tick it again`
        );
      }
      return options ? [[id, options] as [string, ChannelOptions]] : [];
    })
  );

  const mediaIds = [
    ...new Set([
      ...body.posts.flatMap((post) => post.values.flatMap((value) => value.mediaIds)),
      ...[...optionsById.values()].flatMap(channelOptionMediaIds),
    ]),
  ];
  const media = mediaIds.length
    ? await mediaRepository.findManyByIds(organizationId, mediaIds)
    : [];
  // Shared agency media (customerId null) is allowed; client-owned media must be in scope.
  const mediaInScope = media.filter((item) => {
    if (scope.customerIds === 'all') return true;
    if (item.customerId == null) return true;
    return scope.customerIds.includes(item.customerId);
  });
  const mediaById = new Map<string, PostMedia>(
    mediaInScope.map((item) => [
      item.id,
      {
        id: item.id,
        url: item.path,
        type: item.type === 'VIDEO' ? 'video' : 'image',
        format: item.format === 'REEL' ? 'reel' : item.format === 'STORY' ? 'story' : 'post',
        alt: item.alt,
        mimeType: item.mimeType,
        width: item.width,
        height: item.height,
        fileSize: item.fileSize,
      },
    ])
  );
  if (mediaById.size !== mediaIds.length) {
    throw new HttpError(400, 'Some attached media files no longer exist');
  }

  const tagIds = [...new Set(body.tagIds)];
  const tags = tagIds.length ? await tagRepository.findManyByIds(organizationId, tagIds) : [];
  if (tags.length !== tagIds.length) {
    throw new HttpError(400, 'Some selected tags no longer exist');
  }

  let refused: string | null = null;
  const threads = body.posts.map((post) => {
    const integration = integrationById.get(post.integrationId);
    if (!integration) {
      throw new HttpError(400, 'One of the selected channels no longer exists');
    }
    if (!isDraft && integration.disabled) {
      throw new HttpError(400, `${integration.name} is disabled. Enable it or remove it.`);
    }
    if (!isDraft && integration.refreshNeeded) {
      throw new HttpError(400, `${integration.name} must be reconnected before posting`);
    }

    const maxLength =
      integrationRegistry.get(integration.providerIdentifier)?.maxLength() ??
      POST_CONTENT_MAX_LENGTH;

    const firstComment = post.firstComment?.trim() || null;
    if (firstComment && !isDraft && firstComment.length > maxLength) {
      throw new HttpError(
        400,
        `${integration.name}: first comment can be at most ${maxLength} characters (${firstComment.length} used)`
      );
    }

    const values = post.values.map((value, index) => {
      const content = value.content.trim();
      if (!content && value.mediaIds.length === 0) {
        throw new HttpError(
          400,
          index === 0 ? 'Write something or attach media' : `Comment ${index} is empty`
        );
      }
      if (!isDraft && content.length > maxLength) {
        throw new HttpError(
          400,
          `${integration.name}: posts can be at most ${maxLength} characters (${content.length} used)`
        );
      }
      return {
        content,
        media: withPostFormat(
          value.mediaIds.map((id) => {
            const item = mediaById.get(id)!;
            const old = mediaBefore.get(integration.id)?.get(id);
            return {
              ...item,
              ...altOf(value.mediaAlts?.[id], old, item),
              format: value.mediaFormats?.[id] ?? item.format,
            };
          })
        ),
        delay: index === 0 ? 0 : value.delay,
      };
    });

    const options = optionsById.get(integration.id);
    const thumbnailId = options?.youtube?.thumbnailMediaId;
    if (thumbnailId) {
      const attached = new Set(post.values.flatMap((value) => value.mediaIds));
      const wrong = thumbnailProblem(
        mediaInScope.find((item) => item.id === thumbnailId),
        integration.customerId,
        mediaInScope.filter((item) => attached.has(item.id))
      );
      if (wrong) throw new HttpError(400, `${integration.name}: ${wrong}`);
    }

    const problem = isDraft
      ? null
      : threadPublishProblem(
          integration.providerIdentifier,
          values.map((value, index) => ({
            ...value,
            options: index === 0 ? options : undefined,
            ...(index === 0 && thumbnailId ? { thumbnail: mediaById.get(thumbnailId) } : {}),
          }))
        );
    if (problem) {
      refused ??= `${integration.name}: ${problem}`;
      if (checkRules) throw new HttpError(400, refused);
    }

    return { integrationId: integration.id, firstComment, values, ...(options ? { options } : {}) };
  });

  const onHold =
    !isDraft &&
    threads.some(({ values, firstComment, options }) =>
      hasHold([...values, { content: '', firstComment, settings: { options } }])
    );
  if (onHold && checkRules)
    throw new HttpError(400, `${HOLD_MESSAGE}. You can save it as a draft.`);

  return {
    data: {
      organizationId,
      group,
      state: isDraft || onHold ? 'DRAFT' : 'QUEUE',
      ...(onHold ? { approvalStep: 'INTERNAL' as const } : {}),
      publishDate,
      tagIds,
      creationMethod,
      threads,
    },
    customerIds: integrations.map((integration) => integration.customerId),
    problem: refused,
  };
}

/**
 * The alt text of a file in this post: what was sent, else what the post had, else the library's.
 * Another post with the same picture keeps its own.
 */
function altOf(
  sent: string | undefined,
  before: DraftThread['values'][number]['media'][number] | undefined,
  library: PostMedia
): Pick<PostMedia, 'alt' | 'ownAlt'> {
  if (sent !== undefined) return { alt: sent || null, ownAlt: true };
  // Nobody who saved this looked at the alt text, so an older post keeps being one.
  if (before?.alt !== undefined) {
    return { alt: before.alt, ...(before.ownAlt ? { ownAlt: true } : {}) };
  }
  return { alt: library.alt, ownAlt: true };
}

/** Made without a person watching: no error to read, and no alert to the client. */
const AUTOMATIC_METHODS = new Set<SocialCreationMethod>(['AUTOPOST', 'API']);

/**
 * A post about to be scheduled for a client who approves posts becomes a draft at their step.
 * `before` is the post as it was when it is edited: what is agreed stays agreed as long as the
 * client would see the same post, just like when it is dragged to another day. `alert` is the client
 * to tell that something waits.
 */
async function withClientApproval(
  { data, customerIds, problem }: BuiltGroup,
  before?: {
    approvalStep: SocialApprovalStep | null;
    threads: DraftThread[];
    agreed: boolean;
    createdAt: Date[];
  }
): Promise<{ data: CreateGroupData; alert: string | null }> {
  if (data.state !== 'QUEUE') return { data, alert: null };
  const { organizationId } = data;
  const sameContent = before ? contentKey(before.threads) === contentKey(data.threads) : false;
  const approving = await findApprovingClients(organizationId, customerIds);
  if (approving.size === 0) return { data, alert: null };
  if (before?.agreed && sameContent) {
    const { approvalStep, createdAt } = before;
    return { data: { ...data, approvalStep, createdAt }, alert: null };
  }
  const client = approvingClientOf(customerIds, approving);
  if (!client) return { data, alert: null };

  const automatic = !before && AUTOMATIC_METHODS.has(data.creationMethod);
  if (automatic) {
    const canGo = !problem && (await hasActiveLogin(organizationId, client.id));
    const approvalStep = canGo ? 'CLIENT' : 'INTERNAL';
    return { data: { ...data, state: 'DRAFT', approvalStep }, alert: null };
  }

  await assertActiveLogin(organizationId, client);
  const alreadyAsked = before?.approvalStep === 'CLIENT' && sameContent;
  return {
    data: { ...data, state: 'DRAFT', approvalStep: 'CLIENT' },
    alert: alreadyAsked ? null : client.id,
  };
}

async function findGroupOrThrow(scope: ClientScope, group: string) {
  const rows = await postRepository.findGroup(scope, group);
  if (rows.length === 0) {
    throw new HttpError(404, 'Post not found');
  }
  return rows;
}

function assertChannelsInScope(
  scope: ClientScope,
  integrations: { id: string; customerId: string | null }[]
) {
  if (scope.customerIds === 'all') return;
  for (const integration of integrations) {
    if (!integration.customerId || !scope.customerIds.includes(integration.customerId)) {
      throw new HttpError(404, 'Not found');
    }
  }
}

// Queues the first post of every channel; comments are queued by the worker
// once the item before them is published. The save itself already succeeded,
// so a queue outage is only logged: the worker's sweep picks the posts up later.
async function queueForPublishing(organizationId: string, group: string, onlyIds?: Set<string>) {
  const rows = await postRepository.findGroup(organizationScope(organizationId), group);
  const jobs = rows
    .filter((row) => (onlyIds ? onlyIds.has(row.id) : !row.parentPostId) && row.state === 'QUEUE')
    .map((row) => ({ postId: row.id, publishDate: row.publishDate, runAt: row.publishDate }));

  try {
    await publishQueue.schedule(jobs);
  } catch (error) {
    console.error(`[social] could not queue post group ${group}`, error);
  }
}

async function toListItems(organizationId: string, posts: PostRow[]): Promise<PostListItem[]> {
  const groups = [...new Set(posts.map((post) => post.group))];
  const [comments, noteRows] = await Promise.all([
    postRepository.countComments(organizationId, groups),
    postRepository.listRootSettings(organizationId, groups),
  ]);

  return posts.map((post) => ({
    id: post.id,
    group: post.group,
    state: toPostState(post.state),
    approvalStep: post.approvalStep,
    clientApproval: Boolean(post.customer?.clientApprovalSince),
    customerId: post.customerId,
    publishDate: post.publishDate.toISOString(),
    content: post.content,
    mediaBrief: post.state === 'DRAFT' ? post.description : null,
    media: withPostFormat(readMedia(post.media)),
    commentsCount: comments.get(`${post.group}:${post.integrationId}`) ?? 0,
    releaseUrl: post.releaseUrl,
    error: post.error,
    channel: toChannel(post.integration),
    tags: toTags(post),
    clientNotes: groupClientNotes(
      noteRows.filter((row) => row.group === post.group && row.customerId === post.customerId)
    ),
  }));
}

export const postService = {
  async list(scope: ClientScope, query: ListPostsQuery): Promise<PostListPage> {
    const { total, results } = await postRepository.list(scope, query.page, query.state, {
      integrationId: query.channel,
      tagId: query.tag,
    });

    return {
      page: query.page,
      pages: Math.ceil(total / POSTS_PAGE_SIZE),
      total,
      results: await toListItems(scope.organizationId, results),
    };
  },

  async listRange(scope: ClientScope, query: CalendarQuery): Promise<PostListItem[]> {
    const start = new Date(query.startDate);
    const end = new Date(query.endDate);
    if (end <= start) {
      throw new HttpError(400, 'endDate must be after startDate');
    }
    if (end.getTime() - start.getTime() > CALENDAR_MAX_RANGE_DAYS * 24 * 60 * 60 * 1000) {
      throw new HttpError(400, `The date range can be at most ${CALENDAR_MAX_RANGE_DAYS} days`);
    }

    return toListItems(scope.organizationId, await postRepository.listRange(scope, start, end));
  },

  // Moves every channel of the group to the new date. A failed post is queued
  // again; drafts stay drafts.
  async reschedule(scope: ClientScope, group: string, body: ReschedulePostBody): Promise<void> {
    const rows = await findGroupOrThrow(scope, group);
    if (rows.some((row) => row.state === 'PUBLISHED')) {
      throw new HttpError(409, 'Published posts cannot be moved');
    }

    const date = new Date(body.date);
    const isDraft = rows.every((row) => row.state === 'DRAFT');
    if (!isDraft && date.getTime() < Date.now() - PAST_DATE_TOLERANCE_MS) {
      throw new HttpError(400, 'Posts can only be moved to a future date');
    }
    // Moving a failed post schedules it again.
    if (!isDraft && hasHold(rows)) throw new HttpError(400, `${HOLD_MESSAGE}.`);

    await postRepository.reschedule(scope, group, date);
    await queueForPublishing(scope.organizationId, group);

    await logAudit({
      action: 'post.reschedule',
      targetType: 'post_group',
      targetId: group,
      metadata: { date: body.date },
    });
  },

  // First posting time of the channels (minutes after midnight UTC) that none
  // of them already uses, so automatic posts do not pile up at the same moment.
  // `alsoTaken`: times that the caller gave away itself, for plain drafts hold no time.
  async nextFreeSlot(
    organizationId: string,
    integrationIds: string[],
    alsoTaken: readonly Date[] = []
  ): Promise<Date> {
    const integrations = await integrationRepository.findManyByIds(organizationId, integrationIds);
    const configured = integrations.flatMap((integration) =>
      readPostingTimes(integration.postingTimes)
    );
    const times = [...new Set(configured.length ? configured : DEFAULT_POSTING_TIMES)].sort(
      (a, b) => a - b
    );

    const now = Date.now();
    const end = new Date(now + FREE_SLOT_SEARCH_DAYS * DAY_MS);
    const taken = new Set(
      [
        ...(await postRepository.findTakenDates(
          organizationId,
          integrationIds,
          new Date(now),
          end
        )),
        ...alsoTaken,
      ].map((date) => date.getTime())
    );

    const today = new Date(now);
    const startOfDay = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
    for (let day = 0; day <= FREE_SLOT_SEARCH_DAYS; day++) {
      for (const time of times) {
        const slot = startOfDay + day * DAY_MS + time * 60 * 1000;
        if (slot > now && !taken.has(slot)) {
          return new Date(slot);
        }
      }
    }
    return end;
  },

  // Queues the channels that failed again, now. Channels that are already live are left
  // alone, so a partly published group can be finished without posting anything twice.
  async retryFailed(scope: ClientScope, group: string): Promise<void> {
    const rows = await findGroupOrThrow(scope, group);
    const failed = rows.filter((row) => row.state === 'ERROR');
    if (failed.length === 0) {
      throw new HttpError(409, 'Nothing failed in this post');
    }
    if (hasHold(failed)) throw new HttpError(400, `${HOLD_MESSAGE}.`);

    const integrations = await integrationRepository.findManyByIds(scope.organizationId, [
      ...new Set(failed.map((row) => row.integrationId)),
    ]);
    const blocked = integrations.find((row) => row.disabled || row.refreshNeeded);
    if (blocked) {
      throw new HttpError(
        400,
        blocked.disabled
          ? `${blocked.name} is disabled. Enable it first.`
          : `${blocked.name} must be reconnected first`
      );
    }

    await postRepository.requeueFailed(scope, group, new Date());

    // First posts and comments under a live post can go out now; the rest of a thread
    // follows once the item before it is published.
    const stateById = new Map(rows.map((row) => [row.id, row.state]));
    const retryIds = new Set(
      failed
        .filter((row) => !row.parentPostId || stateById.get(row.parentPostId) === 'PUBLISHED')
        .map((row) => row.id)
    );
    await queueForPublishing(scope.organizationId, group, retryIds);

    await logAudit({
      action: 'post.retry',
      targetType: 'post_group',
      targetId: group,
      metadata: { posts: failed.length },
    });
  },

  async getGroup(scope: ClientScope, group: string): Promise<PostGroup> {
    const rows = await findGroupOrThrow(scope, group);
    return toPostGroup(group, rows, await recurrenceService.getForGroup(group));
  },

  // All channels picked in one composer submission share a group id, so they
  // can be edited, moved and deleted together.
  async create(
    scope: ClientScope,
    body: SavePostBody,
    creationMethod: SocialCreationMethod = 'WEB',
    /** Chosen by a caller that wrote it down first, to find the post again after a crash. */
    group: string = randomUUID()
  ): Promise<{ group: string; approvalStep: SocialApprovalStep | null }> {
    const { data, alert } = await withClientApproval(
      await buildGroupData(scope, group, body, creationMethod, {
        checkRules: creationMethod !== 'AUTOPOST',
      })
    );
    const approvalStep = data.approvalStep ?? null;
    await postRepository.createGroup(data);
    await recurrenceService.saveForGroup(scope.organizationId, group, body.recurrence);
    await queueForPublishing(scope.organizationId, group);
    if (alert) alertClient(scope.organizationId, alert);

    await logAudit({
      action: 'post.create',
      targetType: 'post_group',
      targetId: group,
      metadata: {
        state: body.type,
        approvalStep,
        creationMethod,
        recurrence: body.recurrence?.rule ?? null,
      },
    });

    return { group, approvalStep };
  },

  async update(
    scope: ClientScope,
    group: string,
    body: SavePostBody,
    /** The rows this change was made for; when one of them changed since, nothing is written. */
    seen?: readonly PostVersion[]
  ): Promise<{ group: string; approvalStep: SocialApprovalStep | null }> {
    const rows = await findGroupOrThrow(scope, group);
    if (rows.some((row) => row.state === 'PUBLISHED')) {
      throw new HttpError(409, 'Published posts cannot be edited');
    }
    const before = {
      approvalStep: rows[0].approvalStep,
      threads: toPostGroup(group, rows, null).posts.map((post) => ({
        integrationId: post.channel.id,
        firstComment: post.firstComment,
        values: post.values,
        options: post.options,
      })),
      agreed: isAgreed(rows),
      createdAt: rows.map((row) => row.createdAt).sort((a, b) => a.getTime() - b.getTime()),
    };
    const built = await buildGroupData(scope, group, body, rows[0].creationMethod, {
      before: before.threads,
    });
    const { data, alert } = await withClientApproval(built, before);
    const approvalStep: SocialApprovalStep | null =
      built.data.state === 'DRAFT'
        ? stepAfterDraftEdit(before.approvalStep, before.threads, data.threads)
        : (data.approvalStep ?? null);
    // The composer does not send the media brief, so it is carried over to the new rows.
    const description = rows.find((row) => row.description)?.description ?? null;
    await postRepository.replaceGroup(
      {
        ...data,
        approvalStep,
        description,
        clientNotes: keepClientNotes(rows),
        keptSettings: keepOtherSettings(rows, data.publishDate),
      },
      ...(seen ? [seen] : [])
    );
    await recurrenceService.saveForGroup(scope.organizationId, group, body.recurrence);
    await queueForPublishing(scope.organizationId, group);
    if (alert) alertClient(scope.organizationId, alert);

    await logAudit({
      action: 'post.update',
      targetType: 'post_group',
      targetId: group,
      metadata: { state: body.type, approvalStep, recurrence: body.recurrence?.rule ?? null },
    });

    return { group, approvalStep };
  },

  async remove(scope: ClientScope, group: string): Promise<void> {
    const deleted = await postRepository.softDeleteGroup(scope, group);
    if (deleted === 0) {
      throw new HttpError(404, 'Post not found');
    }
    await recurrenceService.deactivateForGroup(group);

    await logAudit({
      action: 'post.remove',
      targetType: 'post_group',
      targetId: group,
    });
  },
};

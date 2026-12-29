import 'server-only';
import { UnrecoverableError } from 'bullmq';
import { getServerEnv } from '@/shared/lib/env';
import { optionsForProvider, readChannelOptions } from '../../config/channel-options';
import { supportsFirstComment } from '../../config/channel-traits';
import { hasHold, HOLD_MESSAGE } from '../../config/hold';
import type { MediaFormat } from '../../config/media';
import { readMediaFormat, withPostFormat } from '../../lib/post-media';
import type { PostMedia } from '../../types/post';
import { waitsForClientApproval } from '../approvals/client-approval';
import { integrationRegistry } from '../integrations/core/integration.registry';
import {
  BadBodyError,
  DisconnectError,
  ProviderError,
  RefreshTokenError,
  TransientProviderError,
} from '../integrations/core/provider.errors';
import type {
  PublishItem,
  PublishMedia,
  PublishResult,
  PublishTarget,
  SocialProvider,
} from '../integrations/core/social-provider.interface';
import { integrationRepository } from '../integrations/integration.repository';
import { integrationService } from '../integrations/integration.service';
import { mediaRepository } from '../media/media.repository';
import { thumbnailProblem } from '../media/thumbnail';
import { notificationService } from '../notifications/notification.service';
import { portalEvents } from '../ops-portal/portal-events.service';
import { postLinks } from '../post-sales/post-links';
import { recurrenceService } from '../posts/recurrence.service';
import { readMedia } from '../posts/post.service';
import { getStorage } from '../storage/storage.factory';
import { webhookService } from '../webhooks/webhook.service';
import { publishQueue, type PublishPostJobData } from './publish.queue';
import { publishRepository } from './publish.repository';

// The sweep also queues posts due soon, in case their job was lost (e.g. Redis was flushed).
const SWEEP_LOOKAHEAD_MS = 60 * 60 * 1000;

const SAVE_ATTEMPTS = 3;
const SAVE_RETRY_MS = 2000;

export type PublishOutcome = 'published' | 'failed' | 'skipped' | 'held';

type PublishablePost = NonNullable<Awaited<ReturnType<typeof publishRepository.findPost>>>;

// Media is referenced by id so files deleted after scheduling are detected. Channel options are only
// part of the item when there are any, so a post without them is sent as it always was.
async function loadItem(provider: SocialProvider, post: PublishablePost): Promise<PublishItem> {
  const items = readMedia(post.media);
  const options = post.parentPostId
    ? undefined
    : optionsForProvider(readChannelOptions(post.settings), provider.identifier);
  const thumbnailId = options?.youtube?.thumbnailMediaId;
  const ids = [...items.map((item) => item.id), ...(thumbnailId ? [thumbnailId] : [])];
  if (ids.length === 0) {
    return { content: post.content, media: [], ...(options ? { options } : {}) };
  }

  const rows = await mediaRepository.findManyByIds(post.organizationId, ids);
  const rowById = new Map(rows.map((row) => [row.id, row]));
  const storage = getStorage();
  const appUrl = getServerEnv().APP_URL;

  function toMedia({ id, type, alt, ownAlt, format }: Omit<PostMedia, 'url'>): PublishMedia {
    const row = rowById.get(id);
    if (!row) {
      throw new BadBodyError(provider.identifier, 'An attached media file was deleted');
    }
    return {
      id,
      type,
      // What was picked for this post, and what the client said yes to. Posts from before this was
      // kept go out in the format of the library.
      format: readMediaFormat(format) ?? (row.format.toLowerCase() as MediaFormat),
      mimeType: row.mimeType ?? 'application/octet-stream',
      alt,
      ...(ownAlt ? { ownAlt } : {}),
      url: new URL(row.path, appUrl).toString(),
      read: () => storage.read(row.name),
      open: () => storage.open(row.name),
    };
  }

  const media = withPostFormat(items.map(toMedia));
  if (thumbnailId) {
    // Checked when it was saved, but the post or the file may belong to someone else by now.
    const problem = thumbnailProblem(
      rowById.get(thumbnailId),
      post.customerId,
      items.map((item) => rowById.get(item.id)!)
    );
    if (problem) throw new BadBodyError(provider.identifier, problem);
  }
  return {
    content: post.content,
    media,
    ...(options ? { options } : {}),
    ...(thumbnailId ? { thumbnail: toMedia({ id: thumbnailId, type: 'image', alt: null }) } : {}),
  };
}

function blockedReason(post: PublishablePost, provider: SocialProvider | undefined) {
  const { integration } = post;
  if (!provider) {
    return `The ${integration.providerIdentifier} provider is not available`;
  }
  if (integration.deletedAt) {
    return `${integration.name} was removed`;
  }
  if (integration.disabled) {
    return `${integration.name} is disabled`;
  }
  if (integration.refreshNeeded) {
    return `${integration.name} must be reconnected`;
  }
  return null;
}

// Best-effort: the main post already succeeded; a failed first comment is logged only.
async function publishFirstComment(
  provider: SocialProvider,
  post: PublishablePost,
  releaseId: string
): Promise<void> {
  const message = post.firstComment?.trim();
  if (!message || post.parentPostId || !supportsFirstComment(provider.identifier)) {
    return;
  }

  try {
    const content = await postLinks.rewriteComment(post, message, provider);
    await provider.comment(
      {
        internalId: post.integration.internalId,
        accessToken: await integrationService.getAccessToken(post.integration),
      },
      { rootReleaseId: releaseId, parentReleaseId: releaseId },
      { content, media: [] }
    );
  } catch (error) {
    console.error(
      `[social] first comment failed for post ${post.id} (${provider.identifier}):`,
      error instanceof Error ? error.message : error
    );
  }
}

function integrationSettings(additionalSettings: unknown): Record<string, unknown> | undefined {
  if (
    additionalSettings &&
    typeof additionalSettings === 'object' &&
    !Array.isArray(additionalSettings)
  ) {
    return additionalSettings as Record<string, unknown>;
  }
  return undefined;
}

interface Published {
  target: PublishTarget;
  item: PublishItem;
  result: PublishResult;
}

async function publishToProvider(
  provider: SocialProvider,
  post: PublishablePost,
  isLastAttempt: boolean
): Promise<Published> {
  const target = {
    internalId: post.integration.internalId,
    accessToken: await integrationService.getAccessToken(post.integration),
    settings: integrationSettings(post.integration.additionalSettings),
    isLastAttempt,
  };
  const item = await postLinks.rewriteForPublish(post, await loadItem(provider, post), provider);

  if (!post.parentPostId) {
    return { target, item, result: await provider.post(target, item) };
  }

  const root = await publishRepository.findRoot(post);
  if (!root?.releaseId || !post.parentPost?.releaseId) {
    throw new BadBodyError(provider.identifier, 'The first post of this thread was not published');
  }
  const thread = { rootReleaseId: root.releaseId, parentReleaseId: post.parentPost.releaseId };
  return { target, item, result: await provider.comment(target, thread, item) };
}

// The post is live, but a part of it did not work.
function warnTeam(post: PublishablePost, warning: string): void {
  void notificationService
    .create({
      organizationId: post.organizationId,
      customerId: post.customerId,
      type: 'alert',
      content: `${post.integration.name}: ${warning}`,
      link: '/dashboard/social/calendar',
    })
    .catch((err) => console.error('[publish] warning notify failed', err));
}

// Runs last: the post is saved as published and everything that has to follow is queued, so
// nothing is lost or sent twice when this fails or the worker stops halfway.
async function finishPublished(
  provider: SocialProvider,
  post: PublishablePost,
  { target, item, result }: Published
): Promise<void> {
  if (post.parentPostId || !provider.afterPublished) {
    return;
  }
  try {
    const warning = await provider.afterPublished(target, item, result);
    if (warning) warnTeam(post, warning);
  } catch (error) {
    console.error(`[social] last step of post ${post.id} (${provider.identifier}) failed:`, error);
    warnTeam(
      post,
      `The post is live, but a part of it did not work. Check it on ${provider.name}.`
    );
  }
}

// Marks the item (and what follows it) as failed and tells the agency.
async function failPost(
  post: PublishablePost,
  platform: string,
  message: string,
  body?: string
): Promise<'failed'> {
  await publishRepository.markFailed(post, { platform, message, body });
  void notificationService
    .postFailed(post.organizationId, {
      customerId: post.customerId,
      group: post.group,
      platform,
      message,
      // A comment only runs once the post before it is published.
      underLivePost: Boolean(post.parentPostId),
    })
    .catch((err) => console.error('[publish] post_failed notify failed', err));
  void portalEvents.postFailed(post.organizationId, post.id, message);
  await continueRecurrence(post);
  return 'failed';
}

// Back to the agency's review instead of going out; nothing is lost and the team is told once.
async function holdPost(
  post: PublishablePost,
  reason: 'not_approved' | 'open_hold'
): Promise<'held'> {
  const moved =
    reason === 'open_hold'
      ? await publishRepository.returnHeld(post, `Not published: ${HOLD_MESSAGE}.`)
      : await publishRepository.returnToReview(post);
  if (moved > 0) {
    void notificationService
      .publishHeld(post.organizationId, {
        customerId: post.customerId,
        customerName: post.customer?.name ?? null,
        group: post.group,
        reason,
      })
      .catch((err) => console.error('[publish] publish_held notify failed', err));
  }
  return 'held';
}

// The post is live now. If that cannot be saved, the job must end here: running it again
// would post it twice. The sweep then marks the post for a person to check.
async function savePublished(
  postId: string,
  { releaseId, releaseUrl }: PublishResult
): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await publishRepository.markPublished(postId, { releaseId, releaseUrl });
      return;
    } catch (error) {
      if (attempt >= SAVE_ATTEMPTS) {
        throw new UnrecoverableError(`Post ${postId} is live but was not saved: ${String(error)}`);
      }
      await new Promise((resolve) => setTimeout(resolve, SAVE_RETRY_MS));
    }
  }
}

// Clones the next run once every channel of the group is done. A failed channel does not
// end the series: the next run tries it again.
async function continueRecurrence(post: PublishablePost): Promise<void> {
  if (post.parentPostId) {
    return;
  }
  try {
    await recurrenceService.afterGroupFinished(post.organizationId, post.group);
  } catch (error) {
    console.error(`[social] recurrence clone failed for group ${post.group}`, error);
  }
}

export const publishService = {
  // Publishes one item of a thread and queues the next one after its delay.
  // Provider errors fail the post right away; temporary ones (platform busy, network)
  // are retried by the queue and only fail the post on the last attempt.
  async publish(data: PublishPostJobData, isLastAttempt: boolean): Promise<PublishOutcome> {
    const post = await publishRepository.findPost(data.postId);
    if (!post || post.deletedAt || post.state !== 'QUEUE') {
      return 'skipped';
    }
    if (!post.parentPostId && post.publishDate.toISOString() !== data.publishDate) {
      return 'skipped';
    }
    if (post.parentPostId && post.parentPost?.state !== 'PUBLISHED') {
      return 'skipped';
    }
    // The last guard: however this post got into the queue, the client's yes is missing.
    if (waitsForClientApproval(post, post.customer?.clientApprovalSince)) {
      return holdPost(post, 'not_approved');
    }
    const texts = await publishRepository.findGroupTexts(post);
    if (hasHold(texts.filter((row) => row.state === 'QUEUE'))) {
      // A post that is partly live cannot be edited as a draft any more, so there it fails.
      return texts.some((row) => row.state === 'PUBLISHED')
        ? failPost(post, post.integration.providerIdentifier, `${HOLD_MESSAGE}.`)
        : holdPost(post, 'open_hold');
    }

    const provider = integrationRegistry.get(post.integration.providerIdentifier);
    const blocked = blockedReason(post, provider);
    if (blocked || !provider) {
      return failPost(post, post.integration.providerIdentifier, blocked ?? 'Unknown provider');
    }

    let published: Published;
    try {
      published = await publishToProvider(provider, post, isLastAttempt);
    } catch (error) {
      if (error instanceof RefreshTokenError || error instanceof DisconnectError) {
        await integrationRepository.markRefreshNeeded(post.integration.id);
      }
      const canRetry = !(error instanceof ProviderError) || error instanceof TransientProviderError;
      if (canRetry && !isLastAttempt) {
        throw error;
      }

      return error instanceof ProviderError
        ? failPost(post, provider.identifier, error.message, error.body)
        : failPost(
            post,
            provider.identifier,
            `Could not publish to ${provider.name}`,
            String(error)
          );
    }

    const { result } = published;
    await savePublished(post.id, result);
    if (result.warning) warnTeam(post, result.warning);
    if (!post.parentPostId) {
      await publishFirstComment(provider, post, result.releaseId);
      await continueRecurrence(post);
      await webhookService.queuePublished(post.integration.id, post.id);
    }

    const next = await publishRepository.findNext(post.id);
    if (next) {
      await publishQueue.schedule([
        {
          postId: next.id,
          publishDate: next.publishDate,
          runAt: new Date(Date.now() + next.delay * 60 * 1000),
        },
      ]);
    }
    await finishPublished(provider, post, published);
    return 'published';
  },

  // Safety net for jobs that never ran: worker downtime, lost Redis data or a
  // crash between publishing an item and queueing the next one.
  async sweep(): Promise<{ queued: number }> {
    const [roots, comments] = await Promise.all([
      publishRepository.findDueRoots(new Date(Date.now() + SWEEP_LOOKAHEAD_MS)),
      publishRepository.findPendingComments(),
    ]);

    const jobs = [
      ...roots.map((post) => ({
        postId: post.id,
        publishDate: post.publishDate,
        runAt: post.publishDate,
      })),
      ...comments.map((post) => ({
        postId: post.id,
        publishDate: post.publishDate,
        runAt: new Date(post.parentPost!.updatedAt.getTime() + post.delay * 60 * 1000),
      })),
    ];

    // A job that gave up may have published before it died, so its post is not sent again.
    const interrupted = await publishQueue.findFailed(jobs.map((job) => job.postId));
    for (const postId of interrupted) {
      const post = await publishRepository.findPost(postId);
      if (!post || post.state !== 'QUEUE') continue;
      const { providerIdentifier } = post.integration;
      const name = integrationRegistry.get(providerIdentifier)?.name ?? providerIdentifier;
      await failPost(
        post,
        providerIdentifier,
        `Publishing was interrupted. The post may already be live, so check ${name} before trying again.`
      );
    }

    const pending = jobs.filter((job) => !interrupted.has(job.postId));
    await publishQueue.schedule(pending, { replace: false });
    return { queued: pending.length };
  },
};

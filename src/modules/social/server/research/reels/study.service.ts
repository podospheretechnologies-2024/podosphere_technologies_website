import 'server-only';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { SocialReelStudy } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { redis } from '@/shared/lib/redis';
import { logAudit } from '@/shared/server/audit.service';
import type { ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import { assertRateLimitOf } from '@/shared/server/rate-limit';
import { MADE_LIMITS } from '../../../config/ai-team';
import { POST_CONTENT_MAX_LENGTH } from '../../../config/posts';
import { REEL_LIMITS } from '../../../config/research';
import { cleanReelLink } from '../../../lib/research-reels';
import type {
  ReelNumbers,
  ReelOverview,
  ReelStudyDetail,
  ReelStudyItem,
} from '../../../types/research';
import { aiSettingsService } from '../../ai/ai-settings.service';
import { shorten } from '../../ai/weekly-plan.learning';
import { reelNotes } from '../../ai-team/make.prompt';
import {
  asJson,
  failJob,
  isStale,
  loadActiveJobs,
  reelSubject,
  replaceJob,
  saveJob,
  startJobs,
  toJobInfo,
  type TeamJob,
  type TeamTenant,
} from '../../ai-team/team-jobs';
import { loadTeamClient } from '../../ai-team/team.service';
import { planService } from '../../billing/plan.service';
import { notificationService } from '../../notifications/notification.service';
import { postService } from '../../posts/post.service';
import { privateRangeResponse } from '../../storage/private-range-response';
import { getStorage } from '../../storage/storage.factory';
import { holdGaps } from '../calendar.prompt';
import { reelUsd, versionUsd } from '../cost';
import {
  findByLink,
  loadKnownReels,
  openMetaVideo,
  reelVideoUrl,
  toChoice,
  type KnownReel,
} from './instagram-reel';
import { NO_WATCH_KEY, resolveWatcher } from './reel.run';
import {
  findStudy,
  lastBreakdown,
  lastVersion,
  NO_VIDEO_LEFT,
  videoKey,
  type DraftClaim,
} from './reel.store';
import { saveReelVideo, type SavedVideo } from './reel-video';

const DAY_MS = 24 * 60 * 60 * 1000;
const TITLE_LENGTH = 90;
/** Meta counts the requests of all workspaces together, and publishing needs them too. */
const INSTAGRAM_READS_PER_HOUR = 40;
/** Files from phones and computers, per workspace. */
const UPLOADS_PER_HOUR = 40;
/** Longer than getting a video from Instagram may take. */
const ADD_LOCK_SECONDS = 5 * 60;
/** Saving a draft that takes this long has lost its server. */
const STALE_SAVE_MS = 2 * 60 * 1000;
const SWEEP_AT_ONCE = 200;

const NOT_KNOWN =
  'Instagram gives apps only your own reels and those of business accounts you follow. Choose the video file instead, or follow the account first.';
const CHANGED_MEANWHILE = 'Someone changed this in the meantime. Look at it again.';

// ----------------------------------------------------------------------------- what is sent in

export const addReelSchema = z.union([
  z.object({ key: z.string().min(1).max(500) }),
  z.object({ link: z.string().trim().min(1, 'Paste a link first').max(2048) }),
]);
export const versionSchema = z.object({
  wish: z.string().trim().max(MADE_LIMITS.wish, 'Say it in fewer words').optional(),
});
export const reelDraftSchema = z.object({
  /** `updatedAt` of the version on screen. */
  version: z.iso.datetime('Load the page again'),
  content: z
    .string()
    .trim()
    .min(1, 'Write the caption first')
    .max(POST_CONTENT_MAX_LENGTH, 'The caption is too long'),
  integrationIds: z.array(z.string().min(1)).min(1, 'Pick at least one channel').max(50),
  date: z.iso.datetime({ offset: true, error: 'Pick a day and a time' }),
});
export type ReelDraftBody = z.infer<typeof reelDraftSchema>;

const linkOf = (link: string) => {
  const clean = cleanReelLink(link);
  if (!clean) {
    throw new HttpError(
      400,
      'This is not a link to a reel. Open the reel on Instagram, press Share, then Copy link.'
    );
  }
  return clean;
};

// -------------------------------------------------------------------------------- what is shown

const aiReadyFor = (scope: ClientScope) =>
  aiSettingsService.isTextConfigured(scope).catch(() => false);

const round = (value: number) => Math.round(value * 10_000) / 10_000;

function toItem(study: SocialReelStudy, job: TeamJob | undefined, aiReady: boolean): ReelStudyItem {
  return {
    id: study.id,
    origin: study.origin,
    title: study.title,
    handle: study.handle,
    link: study.link,
    numbers: study.numbers as unknown as ReelNumbers | null,
    seconds: study.seconds,
    videoUntil: videoKey(study) ? (study.fileUntil?.toISOString() ?? null) : null,
    createdAt: study.createdAt.toISOString(),
    job: job ? toJobInfo(job, { outdated: false, aiReady }) : null,
  };
}

async function watchUsd(scope: ClientScope, seconds: number) {
  const watcher = await resolveWatcher(scope);
  return {
    watcher,
    usd: watcher ? round(reelUsd(watcher.config.model, seconds)) : 0,
  };
}

/** A draft that was deleted from the calendar can be made again. */
async function draftIsThere({ organizationId, customerId }: TeamTenant, group: string | null) {
  if (!group) return false;
  const where = { organizationId, customerId, group, deletedAt: null };
  return (await prisma.socialPost.count({ where })) > 0;
}

// ------------------------------------------------------------------------------------ adding

/** `size`: bytes of the video that comes on top. */
async function assertRoom({ organizationId, customerId }: TeamTenant, size = 0): Promise<void> {
  const [count, kept] = await Promise.all([
    prisma.socialReelStudy.count({ where: { organizationId, customerId } }),
    prisma.socialReelStudy.aggregate({
      where: { organizationId, fileKey: { not: null } },
      _sum: { fileSize: true },
    }),
  ]);
  if ((kept._sum.fileSize ?? 0) + size >= REEL_LIMITS.workspaceBytes) {
    throw new HttpError(
      409,
      `The videos of all clients together take up all the room there is. They are deleted after ${REEL_LIMITS.keepDays} days, or remove a reel you do not need.`
    );
  }
  if (count >= REEL_LIMITS.count) {
    throw new HttpError(409, `At most ${REEL_LIMITS.count} reels per client. Remove one first.`);
  }
}

/** File names of phones ("VID_2026.mp4") say little, but more than nothing. */
function fileTitle(fileName: string): string {
  return shorten(fileName.replace(/\.[a-z0-9]{2,4}$/i, '').replace(/[_]+/g, ' '), TITLE_LENGTH);
}

async function createStudy(
  tenant: TeamTenant,
  video: SavedVideo,
  about: { reel: KnownReel | null; link: string | null; title: string },
  userId: string
): Promise<{ id: string }> {
  const { reel, link, title } = about;
  try {
    // Looked at again: others may have added theirs while this one was on its way.
    await assertRoom(tenant, video.size);
    return await prisma.socialReelStudy.create({
      data: {
        organizationId: tenant.organizationId,
        customerId: tenant.customerId,
        origin: reel?.origin ?? 'UPLOAD',
        title,
        handle: reel?.handle.slice(0, 64) || null,
        link: reel?.link ?? link,
        caption: reel?.caption ?? null,
        ...(reel ? { numbers: asJson(reel.numbers) } : {}),
        fileKey: video.key,
        fileSize: video.size,
        seconds: video.seconds,
        fileUntil: new Date(Date.now() + REEL_LIMITS.keepDays * DAY_MS),
        createdById: userId,
      },
      select: { id: true },
    });
  } catch (error) {
    await getStorage().removePrivate(video.key);
    throw error;
  }
}

const reelTitle = (reel: KnownReel) =>
  shorten(reel.caption ?? '', TITLE_LENGTH) || `Reel of ${reel.handle}`;

/** Gets a reel the app knows from Instagram, or opens the one that was added before. */
async function addKnown(
  tenant: TeamTenant,
  reel: KnownReel,
  userId: string
): Promise<{ id: string }> {
  const lock = `research:reel-add:${tenant.customerId}:${reel.link}`;
  if (!(await redis.set(lock, '1', 'EX', ADD_LOCK_SECONDS, 'NX'))) {
    throw new HttpError(409, 'This reel is being added already. Wait a moment.');
  }
  try {
    return await fetchKnown(tenant, reel, userId);
  } finally {
    await redis.del(lock).catch(() => undefined);
  }
}

async function fetchKnown(
  tenant: TeamTenant,
  reel: KnownReel,
  userId: string
): Promise<{ id: string }> {
  const own = { organizationId: tenant.organizationId, customerId: tenant.customerId };
  const before = await prisma.socialReelStudy.findMany({
    where: { ...own, link: reel.link, fileKey: { not: null } },
    orderBy: { createdAt: 'desc' },
  });
  const there = before.find((study) => videoKey(study));
  if (there) return { id: there.id };
  await assertRoom(tenant);
  await assertRateLimitOf(
    `research:reels:${tenant.organizationId}`,
    INSTAGRAM_READS_PER_HOUR,
    60 * 60,
    'Many reels were added in the last hour. Try again later, or choose the video file.'
  );
  try {
    const { body, size } = await openMetaVideo(await reelVideoUrl(tenant, reel));
    const video = await saveReelVideo(body, size);
    return await createStudy(
      tenant,
      video,
      { reel, link: reel.link, title: reelTitle(reel) },
      userId
    );
  } catch (error) {
    // The screen keeps the link, so that the file goes to the same reel.
    if (error instanceof HttpError) {
      throw new HttpError(error.status, error.message, { link: reel.link });
    }
    throw error;
  }
}

async function sweepOld(now: Date): Promise<number> {
  let removed = 0;
  let after: string | undefined;
  for (;;) {
    const studies = await prisma.socialReelStudy.findMany({
      where: {
        fileKey: { not: null },
        fileUntil: { lte: now },
        ...(after ? { id: { gt: after } } : {}),
      },
      orderBy: { id: 'asc' },
      take: SWEEP_AT_ONCE,
      select: { id: true, fileKey: true },
    });
    for (const { id, fileKey } of studies) {
      try {
        await getStorage().removePrivate(fileKey!);
        await prisma.socialReelStudy.updateMany({
          where: { id },
          data: { fileKey: null, fileSize: 0 },
        });
        removed += 1;
      } catch (error) {
        console.error(`[reels] the video of ${id} was not deleted, tried again tomorrow`, error);
      }
    }
    if (studies.length < SWEEP_AT_ONCE) return removed;
    after = studies.at(-1)!.id;
  }
}

async function sweepLost(now: Date): Promise<number> {
  const storage = getStorage();
  // A day more than a video is kept, so that nothing that is still being saved can be meant.
  const before = now.getTime() - (REEL_LIMITS.keepDays + 1) * DAY_MS;
  const old = (await storage.listPrivate('reels')).filter(
    ({ changedAt }) => changedAt.getTime() < before
  );
  let removed = 0;
  for (let start = 0; start < old.length; start += SWEEP_AT_ONCE) {
    const keys = old.slice(start, start + SWEEP_AT_ONCE).map(({ key }) => key);
    const rows = await prisma.socialReelStudy.findMany({
      where: { fileKey: { in: keys } },
      select: { fileKey: true },
    });
    const known = new Set(rows.map(({ fileKey }) => fileKey));
    for (const key of keys.filter((item) => !known.has(item))) {
      try {
        await storage.removePrivate(key);
        removed += 1;
      } catch (error) {
        console.error(`[reels] ${key} was not deleted, tried again tomorrow`, error);
      }
    }
  }
  return removed;
}

/** For the agency only: nothing of this may be shown in the client portal. */
export const reelStudyService = {
  async overview(scope: ClientScope): Promise<ReelOverview> {
    const client = await loadTeamClient(scope);
    const { organizationId, customerId } = client;
    const [studies, known, text, clientKey, { watcher, usd }] = await Promise.all([
      prisma.socialReelStudy.findMany({
        where: { organizationId, customerId },
        orderBy: { createdAt: 'desc' },
        take: REEL_LIMITS.count,
      }),
      loadKnownReels(client),
      aiSettingsService.resolveTextConfig(client.scope).catch(() => null),
      aiSettingsService.isClientOwnedTextConfigured(client.scope).catch(() => false),
      watchUsd(client.scope, 30),
    ]);
    const jobs = await loadActiveJobs(
      client,
      'REEL',
      studies.map((study) => reelSubject(study.id))
    );
    return {
      studies: studies.map((study) =>
        toItem(study, jobs.get(reelSubject(study.id)), text !== null)
      ),
      choices: known.map(toChoice),
      canWatch: watcher !== null,
      watchKeyIsClients: watcher?.isClients ?? false,
      usd30: usd,
      aiReady: text !== null,
      clientKey,
      versionUsd: text ? round(versionUsd(text.model)) : 0,
    };
  },

  async detail(scope: ClientScope, id: string): Promise<ReelStudyDetail> {
    const client = await loadTeamClient(scope);
    const study = await findStudy(client, id);
    const subject = reelSubject(id);
    const [aiReady, jobs, versionJobs, breakdown, done, { usd }] = await Promise.all([
      aiReadyFor(client.scope),
      loadActiveJobs(client, 'REEL', [subject]),
      loadActiveJobs(client, 'REEL_VERSION', [subject]),
      lastBreakdown(client, id),
      lastVersion(client, id),
      watchUsd(client.scope, study.seconds ?? 30),
    ]);
    const versionJob = versionJobs.get(subject);
    const draftGroup = done?.version.draftGroup ?? null;
    const isThere = await draftIsThere(client, draftGroup);
    return {
      ...toItem(study, jobs.get(subject), aiReady),
      caption: study.caption,
      usd,
      breakdown,
      version: versionJob
        ? {
            job: toJobInfo(versionJob, { outdated: false, aiReady }),
            result: done && { ...done.version, draftGroup: isThere ? draftGroup : null },
          }
        : null,
    };
  },

  /** A file from the phone or the computer. `link`: the reel it was saved from, when known. */
  async upload(
    scope: ClientScope,
    input: {
      fileName: string;
      body: ReadableStream<Uint8Array> | null;
      declaredSize?: number;
      link?: string;
    },
    userId: string
  ): Promise<{ id: string }> {
    const client = await loadTeamClient(scope);
    await assertRoom(client);
    await assertRateLimitOf(
      `research:reel-files:${client.organizationId}`,
      UPLOADS_PER_HOUR,
      60 * 60,
      'Many reels were added in the last hour. Try again later.'
    );
    const link = input.link ? linkOf(input.link) : null;
    const reel = link ? findByLink(await loadKnownReels(client), link) : null;
    const video = await saveReelVideo(input.body, input.declaredSize);
    const title = reel ? reelTitle(reel) : fileTitle(input.fileName) || 'Reel';
    return createStudy(client, video, { reel, link, title }, userId);
  },

  /** A reel from the list, or a link to one that Instagram gives to apps. Costs no AI. */
  async add(
    scope: ClientScope,
    input: z.infer<typeof addReelSchema>,
    userId: string
  ): Promise<{ id: string }> {
    const client = await loadTeamClient(scope);
    if ('key' in input) {
      const reel = (await loadKnownReels(client)).find(({ key }) => key === input.key);
      if (!reel) throw new HttpError(404, 'This reel is not in the list any more. Pick another.');
      return addKnown(client, reel, userId);
    }
    const link = linkOf(input.link);
    const reel = findByLink(await loadKnownReels(client), link);
    // Nothing is loaded from Instagram's website: that is not allowed, and it would stop working.
    if (!reel) throw new HttpError(422, NOT_KNOWN, { link, notKnown: true });
    return addKnown(client, reel, userId);
  },

  /** Costs AI credit, so only a press of the button comes here. */
  async start(scope: ClientScope, id: string, userId: string): Promise<void> {
    const client = await loadTeamClient(scope);
    await planService.assertFeature(client.organizationId, 'ai');
    const study = await findStudy(client, id);
    if (!videoKey(study)) throw new HttpError(409, NO_VIDEO_LEFT);
    if (!(await resolveWatcher(client.scope))) throw new HttpError(409, NO_WATCH_KEY);
    const job = await replaceJob(
      client,
      { kind: 'REEL', subject: reelSubject(id), request: {} },
      userId
    );
    if (!job) throw new HttpError(409, 'This reel is being taken apart already.');
    await startJobs([job], { isLong: true });
  },

  async startVersion(
    scope: ClientScope,
    id: string,
    { wish }: { wish?: string },
    userId: string
  ): Promise<void> {
    const client = await loadTeamClient(scope);
    await planService.assertFeature(client.organizationId, 'ai');
    await findStudy(client, id);
    if (!(await lastBreakdown(client, id))) throw new HttpError(409, 'Take the reel apart first.');
    const job = await replaceJob(
      client,
      { kind: 'REEL_VERSION', subject: reelSubject(id), request: { wish: wish || null } },
      userId
    );
    if (!job) throw new HttpError(409, 'Our version is being written already.');
    await startJobs([job]);
  },

  /** Takes our version out of the work file; the one from before comes back. */
  async stopVersion(scope: ClientScope, id: string): Promise<void> {
    const client = await loadTeamClient(scope);
    const subject = reelSubject(id);
    const job = (await loadActiveJobs(client, 'REEL_VERSION', [subject])).get(subject);
    if (!job || (job.status !== 'NEEDS_ANSWER' && !isStale(job))) return;
    await failJob(
      job.id,
      job.status === 'NEEDS_ANSWER' ? 'Taken out of the work file.' : 'It stopped halfway.'
    );
  },

  /** A draft for the team's own review, with the script as notes. Never scheduled or sent. */
  async makeDraft(
    scope: ClientScope,
    id: string,
    body: ReelDraftBody,
    userId: string
  ): Promise<{ group: string }> {
    const client = await loadTeamClient(scope);
    const { organizationId, customerId } = client;
    const study = await findStudy(client, id);
    const done = await lastVersion(client, id);
    if (!done) throw new HttpError(404, 'Our version is not there any more. Load the page again.');
    if (await draftIsThere(client, done.version.draftGroup)) {
      throw new HttpError(409, 'A draft of this was made already. Look in the calendar.');
    }
    if (done.updatedAt.getTime() !== new Date(body.version).getTime()) {
      throw new HttpError(409, CHANGED_MEANWHILE);
    }
    // A draft of an earlier press whose server stopped halfway is finished, not made again.
    const { saving, version } = done;
    const isMade = saving !== null && (await draftIsThere(client, saving.group));
    if (!isMade && saving?.since && Date.parse(saving.since) > Date.now() - STALE_SAVE_MS) {
      throw new HttpError(409, 'A draft of this is being saved right now. Wait a moment.');
    }
    const claim: DraftClaim = { group: saving?.group ?? randomUUID() };
    // Of two people who press at the same time, only one goes on.
    const claimedAt = new Date();
    const isClaimed = await saveJob(done, {
      decidedAt: claimedAt,
      decidedById: userId,
      output: asJson({ ...version, saving: { ...claim, since: claimedAt.toISOString() } }),
    });
    if (!isClaimed) throw new HttpError(409, CHANGED_MEANWHILE);
    const claimed = { id: done.id, decidedAt: claimedAt };
    let { group } = claim;
    try {
      if (!isMade) {
        ({ group } = await postService.create(
          client.scope,
          {
            type: 'draft',
            date: body.date,
            tagIds: [],
            posts: [...new Set(body.integrationIds)].map((integrationId) => ({
              integrationId,
              // A person may have left a gap open; such a draft cannot go out.
              values: [{ content: holdGaps(body.content), mediaIds: [], delay: 0 }],
            })),
          },
          'AI',
          group
        ));
      }
      const { script, sound, needs } = version;
      await prisma.socialPost.updateMany({
        where: {
          organizationId,
          customerId,
          group,
          deletedAt: null,
          // Somebody may have gone on with it in the calendar since.
          ...(isMade ? { state: 'DRAFT' as const, approvalStep: null } : {}),
        },
        data: {
          approvalStep: 'INTERNAL',
          // Never published; it tells whoever films it what to do.
          description: [
            reelNotes(script),
            ...(sound ? [`Sound: ${sound}`] : []),
            ...(needs.length ? [`Needed: ${needs.join(', ')}`] : []),
          ].join('\n'),
        },
      });
    } catch (error) {
      // The group stays with the version: when the draft was saved after all, the next press finds it.
      await prisma.socialAiTeamJob
        .updateMany({
          where: claimed,
          data: {
            decidedAt: null,
            updatedAt: done.updatedAt,
            output: asJson({ ...version, saving: claim }),
          },
        })
        .catch((releaseError) => console.error('[reels] a claim was not released', releaseError));
      throw error;
    }
    await prisma.socialAiTeamJob.updateMany({
      where: claimed,
      data: { output: asJson({ ...version, draftGroup: group }) },
    });
    await logAudit({
      action: 'research.reel_draft',
      targetType: 'post_group',
      targetId: group,
      metadata: { customerId, study: id, reel: study.link },
    });
    void notificationService
      .approvalNeeded(organizationId, customerId, group, 'INTERNAL', userId)
      .catch((error) => console.error('[reels] approval_needed notify failed', error));
    return { group };
  },

  /** The video, what was found and our version go. Drafts on the calendar stay. */
  async remove(scope: ClientScope, id: string): Promise<void> {
    const client = await loadTeamClient(scope);
    const { organizationId, customerId } = client;
    const study = await findStudy(client, id);
    if (study.fileKey) await getStorage().removePrivate(study.fileKey);
    // A job that still runs finds its row gone and stores nothing.
    await prisma.$transaction([
      prisma.socialAiTeamJob.deleteMany({
        where: {
          organizationId,
          customerId,
          kind: { in: ['REEL', 'REEL_VERSION'] },
          subject: reelSubject(id),
        },
      }),
      prisma.socialReelStudy.deleteMany({ where: { id, organizationId, customerId } }),
    ]);
    await logAudit({
      action: 'research.reel_remove',
      targetType: 'SocialReelStudy',
      targetId: id,
      metadata: { customerId, title: study.title },
    });
  },

  async video(scope: ClientScope, id: string, range: string | null): Promise<Response> {
    const key = videoKey(await findStudy(await loadTeamClient(scope), id));
    if (!key) throw new HttpError(404, 'The video was deleted.');
    return privateRangeResponse({ key, mimeType: 'video/mp4' }, range);
  },

  /**
   * Every day, for all clients: private copies whose days are over, and files that no reel knows, e.g.
   * of an upload that stopped halfway. What was found stays.
   */
  async sweepVideos(now = new Date()): Promise<number> {
    return (await sweepOld(now)) + (await sweepLost(now));
  },
};

import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => {
  const model = () => ({
    findMany: vi.fn(),
    findFirst: vi.fn(),
    count: vi.fn(),
    aggregate: vi.fn(),
    create: vi.fn(),
    updateMany: vi.fn(),
    deleteMany: vi.fn(),
  });
  return {
    socialReelStudy: model(),
    socialAiTeamJob: model(),
    socialPost: model(),
    $transaction: vi.fn((work: Promise<unknown>[]) => Promise.all(work)),
  };
});
const storage = vi.hoisted(() => ({ removePrivate: vi.fn(), listPrivate: vi.fn() }));
const redis = vi.hoisted(() => ({ set: vi.fn(), del: vi.fn() }));
const instagram = vi.hoisted(() => ({
  loadKnownReels: vi.fn(),
  reelVideoUrl: vi.fn(),
  openMetaVideo: vi.fn(),
}));
const jobs = vi.hoisted(() => ({
  replaceJob: vi.fn(),
  startJobs: vi.fn(),
  loadActiveJobs: vi.fn(),
  saveJob: vi.fn(),
}));
const store = vi.hoisted(() => ({ lastBreakdown: vi.fn(), lastVersion: vi.fn() }));
const saveReelVideo = vi.hoisted(() => vi.fn());
const resolveWatcher = vi.hoisted(() => vi.fn());
const create = vi.hoisted(() => vi.fn());
vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/prisma', () => ({ prisma: db }));
vi.mock('@/shared/lib/redis', () => ({ redis }));
vi.mock('@/shared/server/audit.service', () => ({ logAudit: vi.fn() }));
vi.mock('@/shared/server/rate-limit', () => ({ assertRateLimitOf: vi.fn() }));
vi.mock('../../ai/ai-settings.service', () => ({ aiSettingsService: {} }));
vi.mock('../../ai-team/team.queue', () => ({ enqueueTeamJobs: vi.fn() }));
vi.mock('../../ai-team/team-jobs', async (original) => ({
  ...(await original<object>()),
  ...jobs,
}));
vi.mock('../../ai-team/team.service', () => ({
  loadTeamClient: async () => ({ organizationId: 'o1', customerId: 'c1', scope: {} }),
}));
vi.mock('../../billing/plan.service', () => ({ planService: { assertFeature: vi.fn() } }));
vi.mock('../../notifications/notification.service', () => ({
  notificationService: { approvalNeeded: vi.fn(async () => undefined) },
}));
vi.mock('../../posts/post.service', () => ({ postService: { create } }));
vi.mock('../../storage/storage.factory', () => ({ getStorage: () => storage }));
vi.mock('../cost', () => ({}));
vi.mock('./instagram-reel', async () => {
  const { reelCode } = await import('../../../lib/research-reels');
  return {
    ...instagram,
    findByLink: (reels: { link: string }[], link: string) =>
      reels.find((reel) => reelCode(reel.link) === reelCode(link)) ?? null,
  };
});
vi.mock('./reel.run', () => ({ resolveWatcher, NO_WATCH_KEY: 'No Gemini key' }));
vi.mock('./reel.store', async (original) => ({ ...(await original<object>()), ...store }));
vi.mock('./reel-video', () => ({ saveReelVideo }));

import type { ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import { assertRateLimitOf } from '@/shared/server/rate-limit';
import { REEL_LIMITS } from '../../../config/research';
import { reelStudyService } from './study.service';

const SCOPE: ClientScope = { organizationId: 'o1', customerIds: ['c1'] };
const LINK = 'https://www.instagram.com/reel/KNOWN123/';
const KNOWN = {
  key: 'competitor:a1:m1',
  origin: 'COMPETITOR',
  handle: '@rival.tea',
  link: LINK,
  caption: 'Three ways to brew',
  numbers: { views: 1, likes: 2, comments: 3 },
};
const VIDEO = { key: '2026/12/a.mp4', size: 10, seconds: 20 };
const soon = () => new Date(Date.now() + 60_000);
const study = (over: object = {}) => ({
  id: 's1',
  origin: 'UPLOAD',
  title: 'Chai',
  link: null,
  fileKey: VIDEO.key,
  fileUntil: soon(),
  seconds: 20,
  ...over,
});

beforeEach(() => {
  vi.resetAllMocks();
  db.$transaction.mockImplementation((work: Promise<unknown>[]) => Promise.all(work));
  db.socialReelStudy.count.mockResolvedValue(0);
  db.socialReelStudy.aggregate.mockResolvedValue({ _sum: { fileSize: 0 } });
  db.socialReelStudy.findMany.mockResolvedValue([]);
  db.socialReelStudy.create.mockResolvedValue({ id: 's1' });
  db.socialReelStudy.findFirst.mockResolvedValue(study());
  instagram.loadKnownReels.mockResolvedValue([KNOWN]);
  instagram.openMetaVideo.mockResolvedValue({ body: 'body', size: 10 });
  saveReelVideo.mockResolvedValue(VIDEO);
  storage.listPrivate.mockResolvedValue([]);
  redis.set.mockResolvedValue('OK');
  redis.del.mockResolvedValue(1);
});

describe('adding a reel by its link', () => {
  it('gets a known one from Instagram', async () => {
    await reelStudyService.add(SCOPE, { link: `${LINK}?igsh=abc` }, 'u1');
    expect(db.socialReelStudy.create.mock.calls[0][0].data).toMatchObject({
      organizationId: 'o1',
      customerId: 'c1',
      origin: 'COMPETITOR',
      handle: '@rival.tea',
      link: LINK,
      fileKey: VIDEO.key,
    });
  });

  it('loads nothing of an unknown one, and keeps the link for the file', async () => {
    await expect(
      reelStudyService.add(SCOPE, { link: 'instagram.com/reel/OTHER123/?x=1' }, 'u1')
    ).rejects.toMatchObject({
      status: 422,
      details: { link: 'https://www.instagram.com/reel/OTHER123/', notKnown: true },
    });
    await expect(
      reelStudyService.add(SCOPE, { link: 'https://example.com/film.mp4' }, 'u1')
    ).rejects.toMatchObject({ status: 400 });
    expect(instagram.reelVideoUrl).not.toHaveBeenCalled();
    expect(instagram.openMetaVideo).not.toHaveBeenCalled();
  });

  it('opens the one that is there already instead of loading it twice', async () => {
    db.socialReelStudy.findMany.mockResolvedValue([study({ id: 'before' })]);
    expect(await reelStudyService.add(SCOPE, { key: KNOWN.key }, 'u1')).toEqual({ id: 'before' });
    expect(instagram.openMetaVideo).not.toHaveBeenCalled();
  });

  it('gets one video when two people press at once', async () => {
    redis.set.mockResolvedValueOnce(null);
    await expect(reelStudyService.add(SCOPE, { key: KNOWN.key }, 'u2')).rejects.toMatchObject({
      status: 409,
    });
    expect(instagram.openMetaVideo).not.toHaveBeenCalled();
    expect(redis.del).not.toHaveBeenCalled();
    await reelStudyService.add(SCOPE, { key: KNOWN.key }, 'u1');
    expect(redis.del).toHaveBeenCalledWith(`research:reel-add:c1:${LINK}`);
  });

  it('keeps the link when Instagram does not give the video', async () => {
    instagram.reelVideoUrl.mockRejectedValue(new HttpError(422, 'No video'));
    await expect(reelStudyService.add(SCOPE, { key: KNOWN.key }, 'u1')).rejects.toMatchObject({
      status: 422,
      message: 'No video',
      details: { link: LINK },
    });
  });
});

describe('uploading a file', () => {
  const upload = (link?: string) =>
    reelStudyService.upload(SCOPE, { fileName: 'VID_1.mp4', body: null, link }, 'u1');

  it('takes over what is known of its link', async () => {
    await upload(LINK);
    expect(db.socialReelStudy.create.mock.calls[0][0].data).toMatchObject({
      origin: 'COMPETITOR',
      caption: 'Three ways to brew',
      title: 'Three ways to brew',
    });
    await upload();
    expect(db.socialReelStudy.create.mock.calls[1][0].data).toMatchObject({
      origin: 'UPLOAD',
      title: 'VID 1',
      link: null,
    });
  });

  it('counts per workspace, and leaves no file when the room was used up meanwhile', async () => {
    db.socialReelStudy.aggregate
      .mockResolvedValueOnce({ _sum: { fileSize: 0 } })
      .mockResolvedValueOnce({ _sum: { fileSize: REEL_LIMITS.workspaceBytes - 5 } });
    await expect(upload()).rejects.toMatchObject({ status: 409 });
    expect(storage.removePrivate).toHaveBeenCalledWith(VIDEO.key);
    vi.mocked(assertRateLimitOf).mockRejectedValueOnce(new HttpError(429, 'Many reels'));
    saveReelVideo.mockClear();
    await expect(upload()).rejects.toMatchObject({ status: 429 });
    expect(saveReelVideo).not.toHaveBeenCalled();
  });

  it('leaves no file behind when it cannot be written down', async () => {
    db.socialReelStudy.create.mockRejectedValue(new Error('database away'));
    await expect(upload()).rejects.toThrow('database away');
    expect(storage.removePrivate).toHaveBeenCalledWith(VIDEO.key);
  });
});

describe('taking a reel apart', () => {
  it('needs the video and a Gemini key before anything is started', async () => {
    db.socialReelStudy.findFirst.mockResolvedValueOnce(study({ fileUntil: new Date(0) }));
    await expect(reelStudyService.start(SCOPE, 's1', 'u1')).rejects.toMatchObject({ status: 409 });
    resolveWatcher.mockResolvedValue(null);
    await expect(reelStudyService.start(SCOPE, 's1', 'u1')).rejects.toThrow('No Gemini key');
    expect(jobs.replaceJob).not.toHaveBeenCalled();

    resolveWatcher.mockResolvedValue({ config: {} });
    jobs.replaceJob.mockResolvedValueOnce('j1').mockResolvedValueOnce(null);
    await reelStudyService.start(SCOPE, 's1', 'u1');
    expect(jobs.startJobs).toHaveBeenCalledWith(['j1'], { isLong: true });
    await expect(reelStudyService.start(SCOPE, 's1', 'u2')).rejects.toMatchObject({ status: 409 });
    expect(jobs.startJobs).toHaveBeenCalledOnce();
  });
});

describe('removing', () => {
  it('takes the file and every job of this reel', async () => {
    await reelStudyService.remove(SCOPE, 's1');
    expect(storage.removePrivate).toHaveBeenCalledWith(VIDEO.key);
    expect(db.socialAiTeamJob.deleteMany).toHaveBeenCalledWith({
      where: {
        organizationId: 'o1',
        customerId: 'c1',
        kind: { in: ['REEL', 'REEL_VERSION'] },
        subject: 'reel:s1',
      },
    });
    expect(db.socialReelStudy.deleteMany).toHaveBeenCalledWith({
      where: { id: 's1', organizationId: 'o1', customerId: 'c1' },
    });
  });

  it('of old videos goes on when one cannot be deleted', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    db.socialReelStudy.findMany.mockResolvedValueOnce([
      { id: 'a', fileKey: 'a.mp4' },
      { id: 'b', fileKey: 'b.mp4' },
    ]);
    storage.removePrivate.mockRejectedValueOnce(new Error('disk')).mockResolvedValue(undefined);
    expect(await reelStudyService.sweepVideos()).toBe(1);
    expect(db.socialReelStudy.updateMany).toHaveBeenCalledOnce();
    expect(db.socialReelStudy.updateMany).toHaveBeenCalledWith({
      where: { id: 'b' },
      data: { fileKey: null, fileSize: 0 },
    });
  });
});

describe('files that no reel knows', () => {
  it('go when they are older than a video is kept, and only those', async () => {
    const now = new Date('2026-12-29T00:00:00Z');
    const file = (name: string, days: number) => ({
      key: `reels/2026/12/${name}.mp4`,
      changedAt: new Date(now.getTime() - days * 24 * 60 * 60 * 1000),
    });
    storage.listPrivate.mockResolvedValue([file('new', 7.5), file('lost', 9), file('known', 9)]);
    db.socialReelStudy.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ fileKey: 'reels/2026/12/known.mp4' }]);
    expect(await reelStudyService.sweepVideos(now)).toBe(1);
    expect(storage.listPrivate).toHaveBeenCalledWith('reels');
    expect(storage.removePrivate).toHaveBeenCalledExactlyOnceWith('reels/2026/12/lost.mp4');
  });
});

describe('saving our version as a draft', () => {
  const updatedAt = new Date('2026-12-29T10:00:00.000Z');
  const version = {
    title: 'Chai',
    script: { hook: 'Hook', scenes: [], voiceover: '', cta: '' },
    sound: 'Calm music',
    needs: ['A cup'],
    caption: 'Chai time',
    hashtags: [],
    leftOut: [],
    draftGroup: null,
  };
  const body = {
    version: updatedAt.toISOString(),
    content: 'Chai time',
    integrationIds: ['i1', 'i1'],
    date: '2027-01-05T05:30:00.000Z',
  };
  beforeEach(() => {
    store.lastVersion.mockResolvedValue({ id: 'j1', updatedAt, version, saving: null });
    db.socialPost.count.mockResolvedValue(0);
    jobs.saveJob.mockResolvedValue(true);
    db.socialAiTeamJob.updateMany.mockResolvedValue({ count: 1 });
    create.mockResolvedValue({ group: 'g1' });
  });

  it('is never scheduled, and has the script as notes for the team', async () => {
    expect(await reelStudyService.makeDraft(SCOPE, 's1', body, 'u1')).toEqual({ group: 'g1' });
    expect(create.mock.calls[0][1]).toMatchObject({
      type: 'draft',
      posts: [{ integrationId: 'i1', values: [{ content: 'Chai time', mediaIds: [] }] }],
    });
    expect(db.socialPost.updateMany.mock.calls[0][0].data).toEqual({
      approvalStep: 'INTERNAL',
      description: 'Reel. Hook: Hook\nSound: Calm music\nNeeded: A cup',
    });
    expect(db.socialAiTeamJob.updateMany.mock.calls[0][0].data.output.draftGroup).toBe('g1');
  });

  it('is made once, from the version on screen', async () => {
    await expect(
      reelStudyService.makeDraft(
        SCOPE,
        's1',
        { ...body, version: '2026-12-29T09:00:00.000Z' },
        'u1'
      )
    ).rejects.toMatchObject({ status: 409 });
    jobs.saveJob.mockResolvedValue(false);
    await expect(reelStudyService.makeDraft(SCOPE, 's1', body, 'u1')).rejects.toMatchObject({
      status: 409,
    });
    store.lastVersion.mockResolvedValue({
      id: 'j1',
      updatedAt,
      version: { ...version, draftGroup: 'g0' },
      saving: null,
    });
    db.socialPost.count.mockResolvedValue(1);
    await expect(reelStudyService.makeDraft(SCOPE, 's1', body, 'u1')).rejects.toThrow(/already/);
    expect(create).not.toHaveBeenCalled();
  });

  it('can be tried again when it did not work', async () => {
    create.mockRejectedValue(new HttpError(400, 'Channel is gone'));
    await expect(reelStudyService.makeDraft(SCOPE, 's1', body, 'u1')).rejects.toThrow(
      'Channel is gone'
    );
    const { group } = jobs.saveJob.mock.calls[0][1].output.saving;
    expect(create.mock.calls[0][3]).toBe(group);
    expect(db.socialAiTeamJob.updateMany.mock.calls[0][0].data).toEqual({
      decidedAt: null,
      updatedAt,
      output: { ...version, saving: { group } },
    });
  });

  it('finishes the draft of a press that stopped halfway, and makes no second one', async () => {
    const lost = (since: Date) =>
      store.lastVersion.mockResolvedValue({
        id: 'j1',
        updatedAt,
        version,
        saving: { group: 'lost', since: since.toISOString() },
      });
    lost(new Date());
    await expect(reelStudyService.makeDraft(SCOPE, 's1', body, 'u1')).rejects.toThrow(
      'being saved right now'
    );
    lost(new Date(0));
    db.socialPost.count.mockResolvedValue(1);
    expect(await reelStudyService.makeDraft(SCOPE, 's1', body, 'u1')).toEqual({ group: 'lost' });
    expect(create).not.toHaveBeenCalled();
    expect(db.socialPost.updateMany.mock.calls[0][0]).toMatchObject({
      where: { group: 'lost', state: 'DRAFT', approvalStep: null },
      data: { approvalStep: 'INTERNAL' },
    });
  });

  it('is on hold while a gap in brackets is open', async () => {
    await reelStudyService.makeDraft(SCOPE, 's1', { ...body, content: 'Only [PRICE]' }, 'u1');
    expect(create.mock.calls[0][1].posts[0].values[0].content).toMatch(
      /^\[HOLD: fill in price\] Only/
    );
  });
});

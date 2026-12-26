import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/audit.service', () => ({ logAudit: vi.fn() }));
vi.mock('../billing/plan.service', () => ({ planService: { assertFeature: vi.fn() } }));
vi.mock('../notifications/notification.service', () => ({
  notificationService: { campaignDrafted: vi.fn().mockResolvedValue(null) },
}));
vi.mock('../tags/tag.repository', () => ({
  tagRepository: { findByName: vi.fn(), create: vi.fn() },
}));
vi.mock('./ai-settings.service', () => ({
  aiSettingsService: { isTextConfigured: vi.fn().mockResolvedValue(true) },
}));
vi.mock('./brand-kit.service', () => ({
  brandKitService: { get: vi.fn().mockResolvedValue({}) },
}));
vi.mock('./claude.client', () => ({ askClaude: vi.fn() }));
vi.mock('./weekly-plan.queue', () => ({ enqueueCampaignWeek: vi.fn() }));
vi.mock('./weekly-plan.service', () => ({ weeklyPlanService: { generateForClient: vi.fn() } }));
vi.mock('@/shared/lib/prisma', () => {
  const model = () => ({
    findMany: vi.fn(),
    findFirst: vi.fn(),
    findUnique: vi.fn(),
    count: vi.fn(),
    create: vi.fn(),
    updateMany: vi.fn(),
  });
  return {
    prisma: {
      organization: model(),
      socialCustomer: model(),
      socialIntegration: model(),
      socialPost: model(),
      socialExternalPost: model(),
      socialCampaignTheme: model(),
      socialTag: model(),
    },
  };
});

import { prisma } from '@/shared/lib/prisma';
import { logAudit } from '@/shared/server/audit.service';
import { HttpError } from '@/shared/server/http-error';
import { notificationService } from '../notifications/notification.service';
import { tagRepository } from '../tags/tag.repository';
import { campaignDraftService } from './campaign-theme.drafts';
import {
  campaignThemeChangeSchema,
  campaignThemeService,
  ensureThemeTag,
  suggestThemesSchema,
} from './campaign-theme.service';
import { askClaude } from './claude.client';
import { enqueueCampaignWeek } from './weekly-plan.queue';
import { weeklyPlanService } from './weekly-plan.service';

type Mocked = Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const db = prisma as unknown as Mocked;
const mocked = (fn: unknown) => fn as ReturnType<typeof vi.fn>;

const OWN = { organizationId: 'org-a', customerId: 'client-a' };
const SCOPE = { organizationId: 'org-a', customerIds: ['client-a'] };
const WEEKS = ['2026-12-28', '2027-01-04', '2027-01-11', '2027-01-18', '2027-01-25'];
const JOB = { ...OWN, themeId: 't1', runId: 'run-1', index: 0 };
const BODY = { month: '2027-01', goal: 'LEADS' as const, focus: 'Store check' };
const TEXT = { title: 'Slow store', message: 'Speed sells', hook: '', cta: '' };

function row(fields: Record<string, unknown> = {}) {
  return {
    ...OWN,
    ...TEXT,
    id: 't1',
    month: '2027-01',
    goal: 'LEADS',
    focus: 'Store check',
    launchDate: null,
    options: [],
    angles: [{ monday: '2027-01-04', angle: 'Mobile data' }],
    status: 'ACTIVE',
    tagId: null,
    draftStatus: 'NONE',
    draftWeeks: null,
    draftWeeksDone: 0,
    draftRunId: null,
    draftNote: null,
    updatedAt: new Date('2026-12-26T05:59:00Z'),
    organization: { timeZone: 'Asia/Kolkata' },
    customer: { name: 'Client A' },
    ...fields,
  };
}
const running = (fields: Record<string, unknown> = {}) =>
  row({ draftStatus: 'RUNNING', draftRunId: 'run-1', draftWeeks: WEEKS, ...fields });
const lastUpdate = () => db.socialCampaignTheme.updateMany.mock.calls.at(-1)?.[0];

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-26T06:00:00Z'));
  db.organization.findUnique.mockResolvedValue({ timeZone: 'Asia/Kolkata' });
  db.socialCustomer.findFirst.mockResolvedValue({ name: 'Client A', autoPlanImages: false });
  db.socialIntegration.findMany.mockResolvedValue([{ id: 'fb' }]);
  db.socialPost.findMany.mockResolvedValue([]);
  db.socialPost.count.mockResolvedValue(0);
  db.socialExternalPost.findMany.mockResolvedValue([]);
  db.socialCampaignTheme.findMany.mockResolvedValue([]);
  db.socialCampaignTheme.findFirst.mockResolvedValue(null);
  db.socialCampaignTheme.count.mockResolvedValue(0);
  db.socialCampaignTheme.updateMany.mockResolvedValue({ count: 1 });
  db.socialTag.updateMany.mockResolvedValue({ count: 1 });
  mocked(tagRepository.findByName).mockResolvedValue(null);
  mocked(askClaude).mockResolvedValue({
    themes: [{ ...TEXT, angles: ['One'] }],
  });
});
afterEach(() => vi.useRealTimers());

describe('campaign themes', () => {
  it('are those of exactly one client', async () => {
    for (const customerIds of ['all', 'unassigned', [], ['a', 'b']] as const) {
      const scope = { organizationId: 'org-a', customerIds: customerIds as never };
      await expect(campaignThemeService.list(scope)).rejects.toMatchObject({ status: 400 });
    }
  });

  it('stay inside the workspace and the client in every query', async () => {
    db.socialCampaignTheme.findFirst.mockResolvedValue(row({ tagId: 'tag-1' }));
    db.socialCampaignTheme.findMany.mockResolvedValue([row({ tagId: 'tag-1' })]);
    await campaignThemeService.list(SCOPE);
    await campaignThemeService.save(SCOPE, 't1', { action: 'save', ...TEXT, angles: [] });
    await campaignThemeService.startDrafts(SCOPE, 't1');
    await campaignThemeService.end(SCOPE, 't1');
    const { findMany, findFirst, updateMany } = db.socialCampaignTheme;
    const calls = [
      ...findMany.mock.calls,
      ...findFirst.mock.calls,
      ...updateMany.mock.calls,
      ...db.socialPost.findMany.mock.calls,
      ...db.socialPost.count.mock.calls,
    ];
    expect(calls.length).toBeGreaterThanOrEqual(8);
    for (const [query] of calls) expect(query.where).toMatchObject(OWN);
  });

  it('are not found for another client', async () => {
    await expect(campaignThemeService.end(SCOPE, 'other')).rejects.toMatchObject({ status: 404 });
    expect(db.socialCampaignTheme.updateMany).not.toHaveBeenCalled();
  });

  it('are suggested for this month and the next two only', async () => {
    await expect(
      campaignThemeService.suggest(SCOPE, { ...BODY, month: '2027-03' }, 'u1')
    ).rejects.toMatchObject({ status: 400 });
    vi.setSystemTime(new Date('2026-12-30T19:00:00Z')); // the 31st in India
    await expect(
      campaignThemeService.suggest(SCOPE, { ...BODY, month: '2026-12' }, 'u1')
    ).rejects.toThrow('no days left');
    expect(askClaude).not.toHaveBeenCalled();
  });

  it('are kept as a draft, and suggesting again replaces it', async () => {
    await campaignThemeService.suggest(SCOPE, BODY, 'u1');
    const { data } = db.socialCampaignTheme.create.mock.calls[0][0];
    expect(data).toMatchObject({ ...OWN, month: '2027-01', focus: 'Store check' });
    expect(data).not.toHaveProperty('status');
    expect(data.options[0].angles).toHaveLength(5);
    expect(mocked(askClaude).mock.calls[0][0]).toMatchObject({ scope: SCOPE });
    expect(logAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'campaign_theme.suggest' })
    );

    db.socialCampaignTheme.findFirst.mockResolvedValue({ id: 't1' });
    await campaignThemeService.suggest(SCOPE, BODY, 'u1');
    expect(db.socialCampaignTheme.create).toHaveBeenCalledTimes(1);
    expect(lastUpdate().where).toMatchObject({ ...OWN, id: 't1', status: 'DRAFT' });
  });

  it('say so when the AI gives nothing usable, and pass the budget message on', async () => {
    mocked(askClaude).mockResolvedValueOnce({ themes: [{ ...TEXT, title: '', angles: [] }] });
    await expect(campaignThemeService.suggest(SCOPE, BODY, 'u1')).rejects.toMatchObject({
      status: 502,
    });
    vi.spyOn(console, 'error').mockImplementationOnce(() => {});
    mocked(askClaude).mockRejectedValueOnce(new SyntaxError('bad JSON'));
    await expect(campaignThemeService.suggest(SCOPE, BODY, 'u1')).rejects.toThrow('Try again');
    mocked(askClaude).mockRejectedValueOnce(new HttpError(429, 'Budget reached'));
    await expect(campaignThemeService.suggest(SCOPE, BODY, 'u1')).rejects.toThrow('Budget reached');
    expect(db.socialCampaignTheme.create).not.toHaveBeenCalled();
  });

  it('allow one theme in use per month', async () => {
    db.socialCampaignTheme.count.mockResolvedValueOnce(1);
    await expect(campaignThemeService.suggest(SCOPE, BODY, 'u1')).rejects.toMatchObject({
      status: 409,
    });
    const save = { action: 'save' as const, ...TEXT, angles: [] };
    db.socialCampaignTheme.findFirst.mockResolvedValue(row({ status: 'DRAFT' }));
    await campaignThemeService.save(SCOPE, 't1', save);
    expect(lastUpdate().data).toMatchObject({ status: 'ACTIVE', activeKey: 'client-a:2027-01' });
    db.socialCampaignTheme.updateMany.mockRejectedValueOnce({ code: 'P2002' });
    await expect(campaignThemeService.save(SCOPE, 't1', save)).rejects.toMatchObject({
      status: 409,
    });
  });

  it('keep the title once drafts carry it, and never take over another tag', async () => {
    const save = { action: 'save' as const, ...TEXT, title: 'Other', angles: [] };
    db.socialCampaignTheme.findFirst.mockResolvedValueOnce(running());
    await expect(campaignThemeService.save(SCOPE, 't1', save)).rejects.toMatchObject({
      status: 409,
    });
    db.socialCampaignTheme.findFirst.mockResolvedValue(row({ tagId: 'tag-1' }));
    await expect(campaignThemeService.save(SCOPE, 't1', save)).rejects.toThrow('no longer change');
    db.socialCampaignTheme.findFirst.mockResolvedValue(row());
    mocked(tagRepository.findByName).mockResolvedValue({ id: 'weekly' });
    await expect(campaignThemeService.save(SCOPE, 't1', save)).rejects.toThrow('already a tag');
    expect(db.socialCampaignTheme.updateMany).not.toHaveBeenCalled();
  });

  it('change only the angles of weeks that are on the screen', async () => {
    db.socialCampaignTheme.findFirst.mockResolvedValue(row());
    const angles = [
      { monday: '2027-01-11', angle: 'New' },
      { monday: '2026-01-05', angle: 'Not a week of this month' },
    ];
    await campaignThemeService.save(SCOPE, 't1', { action: 'save', ...TEXT, angles });
    expect(lastUpdate().data.angles).toEqual([
      { monday: '2027-01-04', angle: 'Mobile data' },
      { monday: '2027-01-11', angle: 'New' },
    ]);
  });

  it('bring back the tag of the theme when someone deleted it', async () => {
    const theme = { id: 't1', title: 'Slow store', tagId: 'tag-1' };
    expect(await ensureThemeTag('org-a', 'client-a', theme)).toBe('tag-1');
    expect(db.socialTag.updateMany.mock.calls[0][0]).toMatchObject({
      where: { id: 'tag-1', ...OWN },
      data: { deletedAt: null },
    });
    expect(tagRepository.create).not.toHaveBeenCalled();
  });

  it('refuse text that is too long and dates that do not exist', () => {
    const parse = (fields: object) => suggestThemesSchema.safeParse({ ...BODY, ...fields }).success;
    expect(parse({ launchDate: '2027-01-20' })).toBe(true);
    expect(parse({ launchDate: '2027-02-30' })).toBe(false);
    expect(parse({ focus: ' \u200b ' })).toBe(false);
    expect(parse({ focus: 'x'.repeat(301) })).toBe(false);
    expect(parse({ goal: 'SPAM' })).toBe(false);
    expect(campaignThemeChangeSchema.safeParse({ action: 'publish' }).success).toBe(false);
  });
});

describe('starting "Draft the month"', () => {
  it('queues the first week only, and nothing on a second press', async () => {
    db.socialCampaignTheme.findFirst.mockResolvedValue(row());
    await campaignThemeService.startDrafts(SCOPE, 't1');
    const { runId, ...job } = mocked(enqueueCampaignWeek).mock.calls[0][0];
    expect(job).toEqual({ ...OWN, themeId: 't1', index: 0 });
    expect(lastUpdate().data).toMatchObject({
      draftStatus: 'RUNNING',
      draftRunId: runId,
      draftWeeks: WEEKS,
      draftWeeksDone: 0,
    });

    db.socialCampaignTheme.findFirst.mockResolvedValue(running());
    await campaignThemeService.startDrafts(SCOPE, 't1');
    // Two people at the same moment: the second one finds the row changed.
    db.socialCampaignTheme.findFirst.mockResolvedValue(row());
    db.socialCampaignTheme.updateMany.mockResolvedValueOnce({ count: 0 });
    await campaignThemeService.startDrafts(SCOPE, 't1');
    expect(enqueueCampaignWeek).toHaveBeenCalledTimes(1);
  });

  it('takes a run over that has made no progress for half an hour', async () => {
    const updatedAt = new Date('2026-12-26T05:20:00Z');
    db.socialCampaignTheme.findFirst.mockResolvedValue(running({ updatedAt }));
    await campaignThemeService.startDrafts(SCOPE, 't1');
    expect(enqueueCampaignWeek).toHaveBeenCalledTimes(1);
  });

  it('leaves out weeks with posts on 3 days and weeks that the theme has filled', async () => {
    const post = (day: string, tagId?: string) => ({
      publishDate: new Date(`${day}T05:30:00Z`),
      tags: tagId ? [{ tagId }] : [],
    });
    db.socialCampaignTheme.findFirst.mockResolvedValue(row({ tagId: 'tag-1' }));
    db.socialPost.findMany.mockResolvedValue([
      ...['2027-01-04', '2027-01-06', '2027-01-08'].map((day) => post(day)),
      post('2027-01-12', 'tag-1'),
    ]);
    await campaignThemeService.startDrafts(SCOPE, 't1');
    expect(lastUpdate().data.draftWeeks).toEqual(['2026-12-28', '2027-01-18', '2027-01-25']);
  });

  it('says so when the queue is away', async () => {
    vi.spyOn(console, 'error').mockImplementationOnce(() => {});
    db.socialCampaignTheme.findFirst.mockResolvedValue(row());
    mocked(enqueueCampaignWeek).mockRejectedValueOnce(new Error('redis'));
    await expect(campaignThemeService.startDrafts(SCOPE, 't1')).rejects.toMatchObject({
      status: 503,
    });
    expect(lastUpdate().data).toMatchObject({ draftStatus: 'STOPPED' });
  });

  it('stops the run when the theme ends', async () => {
    db.socialCampaignTheme.findFirst.mockResolvedValue(running());
    await campaignThemeService.end(SCOPE, 't1');
    const [ended, stopped] = db.socialCampaignTheme.updateMany.mock.calls.map(([query]) => query);
    expect(ended.data).toEqual({ status: 'ENDED', activeKey: null });
    expect(stopped.data).toMatchObject({ draftStatus: 'STOPPED' });
  });
});

describe('one week of the run', () => {
  const generate = () => mocked(weeklyPlanService.generateForClient);
  beforeEach(() => {
    db.socialCampaignTheme.findFirst.mockResolvedValue(running());
    generate().mockResolvedValue({ created: 4, skipped: false });
  });

  it('drafts its week with its angle, then queues the next', async () => {
    db.socialCampaignTheme.findFirst.mockResolvedValue(running({ draftWeeksDone: 1 }));
    await campaignDraftService.draftWeek({ ...JOB, index: 1 }, false);
    const [client, run] = generate().mock.calls[0];
    expect(client).toEqual(OWN);
    expect(run.week).toMatchObject({ monday: '2027-01-04', days: { from: 0, to: 6 } });
    expect(run.theme).toMatchObject({ title: 'Slow store', angle: 'Mobile data' });
    expect(lastUpdate()).toMatchObject({
      where: { ...OWN, status: 'ACTIVE', draftRunId: 'run-1', draftWeeksDone: 1 },
      data: { draftWeeksDone: 2 },
    });
    expect(enqueueCampaignWeek).toHaveBeenCalledWith({ ...JOB, index: 2 });
  });

  it('is done after the last week and tells the team once', async () => {
    db.socialCampaignTheme.findFirst.mockResolvedValue(running({ draftWeeksDone: 4 }));
    await campaignDraftService.draftWeek({ ...JOB, index: 4 }, false);
    expect(lastUpdate().data).toMatchObject({ draftStatus: 'DONE', draftWeeksDone: 5 });
    expect(enqueueCampaignWeek).not.toHaveBeenCalled();
    expect(notificationService.campaignDrafted).toHaveBeenCalledTimes(1);
  });

  it('does nothing for a run that was ended or replaced', async () => {
    db.socialCampaignTheme.findFirst.mockResolvedValue(null);
    expect(await campaignDraftService.draftWeek(JOB, false)).toMatchObject({ drafted: false });
    expect(generate()).not.toHaveBeenCalled();
    expect(db.socialCampaignTheme.findFirst.mock.calls[0][0].where).toEqual({
      ...OWN,
      id: 't1',
      status: 'ACTIVE',
      draftStatus: 'RUNNING',
      draftRunId: 'run-1',
    });
  });

  it('does not draft a finished week again, but queues the one after it', async () => {
    db.socialCampaignTheme.findFirst.mockResolvedValue(running({ draftWeeksDone: 1 }));
    await campaignDraftService.draftWeek(JOB, false);
    expect(generate()).not.toHaveBeenCalled();
    expect(enqueueCampaignWeek).toHaveBeenCalledWith({ ...JOB, index: 1 });
  });

  it('goes on after a week that needs no drafts, and says why', async () => {
    generate().mockResolvedValue({ created: 0, skipped: true, reason: 'Enough posts.' });
    await campaignDraftService.draftWeek(JOB, false);
    expect(lastUpdate().data).toMatchObject({ draftWeeksDone: 1, draftNote: 'Enough posts.' });
    expect(enqueueCampaignWeek).toHaveBeenCalledTimes(1);
  });

  it('stops when the AI budget is reached', async () => {
    const reason = 'This workspace has reached its monthly AI budget.';
    generate().mockResolvedValue({ created: 0, skipped: true, reason, stop: true });
    await campaignDraftService.draftWeek(JOB, false);
    expect(lastUpdate().data).toEqual({
      draftStatus: 'STOPPED',
      draftNote: `Stopped at week 1 of 5. ${reason}`,
    });
    expect(enqueueCampaignWeek).not.toHaveBeenCalled();
  });

  it('tries an outage again before it stops', async () => {
    generate().mockRejectedValue(new HttpError(502, 'away'));
    await expect(campaignDraftService.draftWeek(JOB, false)).rejects.toThrow('away');
    expect(db.socialCampaignTheme.updateMany).not.toHaveBeenCalled();
    await expect(campaignDraftService.draftWeek(JOB, true)).rejects.toThrow('away');
    expect(lastUpdate().data).toMatchObject({ draftStatus: 'STOPPED' });
  });
});

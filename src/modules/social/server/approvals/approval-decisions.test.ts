import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({
    SESSION_SECRET: 'test-session-secret-at-least-32-chars!!',
    APP_URL: 'http://localhost:4000',
  }),
}));
vi.mock('@/shared/server/access', () => ({ requireClient: vi.fn(), getAccess: vi.fn() }));
vi.mock('@/shared/server/audit.service', () => ({ logAudit: vi.fn() }));
vi.mock('../notifications/notification.service', () => ({
  notificationService: {
    approvalNeeded: vi.fn().mockResolvedValue(null),
    clientDecided: vi.fn().mockResolvedValue(null),
    clientApprovedMany: vi.fn().mockResolvedValue(null),
  },
}));
vi.mock('../ops-portal/portal-events.service', () => ({ portalEvents: { postDecision: vi.fn() } }));
vi.mock('../portal/portal-approval-alert.service', () => ({
  portalApprovalAlertService: { notifyClientApprovalNeeded: vi.fn().mockResolvedValue(undefined) },
}));
vi.mock('../publishing/publish.queue', () => ({ publishQueue: { schedule: vi.fn() } }));
vi.mock('@/shared/lib/prisma', () => {
  const model = () => ({
    findMany: vi.fn(),
    findFirst: vi.fn(),
    findUnique: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    count: vi.fn(),
  });
  return {
    prisma: {
      socialPost: model(),
      socialMedia: model(),
      socialCustomer: model(),
      clientApprover: model(),
      organization: model(),
      socialRecurrence: model(),
    },
  };
});

import { prisma } from '@/shared/lib/prisma';
import { requireClient } from '@/shared/server/access';
import { logAudit } from '@/shared/server/audit.service';
import type { ClientScope } from '@/shared/server/client-scope';
import { notificationService } from '../notifications/notification.service';
import { portalApprovalAlertService } from '../portal/portal-approval-alert.service';
import { publishQueue } from '../publishing/publish.queue';
import { approvalService } from './approval.service';
import { postVersion, type VersionRow } from './post-version';

const db = prisma as unknown as Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const DAY_MS = 86_400_000;
const scope: ClientScope = { organizationId: 'org-a', customerIds: ['client-a'] };
const session = {
  approverId: 'apr-a',
  organizationId: 'org-a',
  customerId: 'client-a',
  mustChangePassword: false,
};
const past = new Date('2020-01-06T05:30:00Z');
const future = new Date(Date.now() + 5 * DAY_MS);

function row(fields: Record<string, unknown> = {}) {
  return {
    id: 'post-1',
    group: 'group-1',
    state: 'DRAFT',
    approvalStep: 'INTERNAL',
    customerId: 'client-a',
    parentPostId: null,
    publishDate: future,
    integrationId: 'channel-1',
    content: 'Hello',
    firstComment: null,
    media: [],
    settings: {},
    integration: {
      name: 'Brand page',
      providerIdentifier: 'facebook',
      disabled: false,
      refreshNeeded: false,
    },
    ...fields,
  };
}

/** The switch of client-a. */
function approval(on: boolean) {
  db.socialCustomer!.findFirst!.mockResolvedValue({
    id: 'client-a',
    name: 'Brand A',
    clientApprovalSince: on ? new Date('2026-12-26T10:00:00Z') : null,
  });
}

const versionOf = (...rows: ReturnType<typeof row>[]) => postVersion(rows as VersionRow[]);
/** The agency user may do only this for client-a. */
const permissions = (...allowed: string[]) =>
  vi.mocked(requireClient).mockResolvedValue({
    user: { id: 'user-1' },
    can: (wanted: string) => allowed.includes(wanted),
  } as never);

const written = (call = 0) => db.socialPost!.updateMany!.mock.calls[call]?.[0];

beforeEach(() => {
  vi.resetAllMocks();
  permissions('approve', 'publish');
  db.socialPost!.findMany!.mockResolvedValue([]);
  db.socialPost!.updateMany!.mockResolvedValue({ count: 1 });
  db.socialMedia!.findMany!.mockResolvedValue([]);
  db.clientApprover!.count!.mockResolvedValue(1);
  db.socialRecurrence!.count!.mockResolvedValue(0);
  db.organization!.findUnique!.mockResolvedValue({ timeZone: 'Asia/Kolkata' });
  for (const notify of Object.values(notificationService)) {
    vi.mocked(notify as () => Promise<unknown>).mockResolvedValue(null);
  }
  vi.mocked(portalApprovalAlertService.notifyClientApprovalNeeded).mockResolvedValue(undefined);
});

describe('agency approve, client approval on', () => {
  beforeEach(() => approval(true));

  it('sends the draft to the client and queues nothing', async () => {
    db.socialPost!.findMany!.mockResolvedValue([row()]);
    const result = await approvalService.agencyAction(scope, 'group-1', 'approve');
    expect(result).toEqual({ approvalStep: 'CLIENT' });
    expect(written()!.data).toEqual({ approvalStep: 'CLIENT', error: null });
    expect(publishQueue.schedule).not.toHaveBeenCalled();
    await vi.waitFor(() =>
      expect(portalApprovalAlertService.notifyClientApprovalNeeded).toHaveBeenCalledTimes(1)
    );
  });

  it('refuses when nobody at the client can log in', async () => {
    db.socialPost!.findMany!.mockResolvedValue([row()]);
    db.clientApprover!.count!.mockResolvedValue(0);
    await expect(approvalService.agencyAction(scope, 'group-1', 'approve')).rejects.toThrow(
      'Brand A has no active portal login'
    );
    expect(db.socialPost!.updateMany).not.toHaveBeenCalled();
  });

  it('cannot approve in place of the client', async () => {
    db.socialPost!.findMany!.mockResolvedValue([row({ approvalStep: 'CLIENT' })]);
    await expect(approvalService.agencyAction(scope, 'group-1', 'approve')).rejects.toMatchObject({
      status: 400,
    });
    expect(db.socialPost!.updateMany).not.toHaveBeenCalled();
  });

  it('logs a new version with what the client had asked for', async () => {
    const clientNotes = [
      { at: '2026-12-26T09:00:00.000Z', text: 'Nice', approverId: 'apr-a' },
      { at: '2026-12-26T10:00:00.000Z', text: 'Other photo', approverId: 'apr-a', kind: 'change' },
    ];
    db.socialPost!.findMany!.mockResolvedValue([
      row({ approvalStep: null, settings: { clientNotes } }),
    ]);
    await approvalService.agencyAction(scope, 'group-1', 'submit_client');
    expect(logAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ newVersion: true, clientAskedFor: 'Other photo' }),
      })
    );
  });
});

describe('agency approve, client approval off', () => {
  beforeEach(() => approval(false));

  it('schedules the post at its time without a message to the client', async () => {
    db.socialPost!.findMany!.mockResolvedValue([row()]);
    const result = await approvalService.agencyAction(scope, 'group-1', 'approve');
    expect(result).toEqual({ approvalStep: 'APPROVED', publishDate: future.toISOString() });
    expect(written()).toMatchObject({
      where: { organizationId: 'org-a', customerId: 'client-a', group: 'group-1', state: 'DRAFT' },
      data: { approvalStep: 'APPROVED', state: 'QUEUE' },
    });
    expect(publishQueue.schedule).toHaveBeenCalledTimes(1);
    expect(portalApprovalAlertService.notifyClientApprovalNeeded).not.toHaveBeenCalled();
  });

  it('needs the permission to publish, and says so', async () => {
    permissions('approve');
    db.socialPost!.findMany!.mockResolvedValue([row()]);
    await expect(approvalService.agencyAction(scope, 'group-1', 'approve')).rejects.toMatchObject({
      status: 403,
      message: expect.stringContaining('not schedule them'),
    });
    expect(db.socialPost!.updateMany).not.toHaveBeenCalled();
    // Reviewing itself needs no more than before.
    await approvalService.agencyAction(scope, 'group-1', 'submit_client');
    expect(written()!.data).toMatchObject({ approvalStep: 'CLIENT' });
  });

  it('schedules only the rows it checked', async () => {
    db.socialPost!.findMany!.mockResolvedValue([row()]);
    await approvalService.agencyAction(scope, 'group-1', 'approve');
    expect(written()!.where).toMatchObject({ id: { in: ['post-1'] } });
  });

  it('gives a late post the next free day', async () => {
    db.socialPost!.findMany!.mockResolvedValue([row({ publishDate: past })]);
    const result = await approvalService.agencyAction(scope, 'group-1', 'approve');
    expect(new Date(result.publishDate!).getTime()).toBeGreaterThan(Date.now());
    expect(written()!.data.publishDate.toISOString()).toBe(result.publishDate);
    expect(result.movedTo).toBeTruthy();
  });

  it('refuses what the channel cannot publish', async () => {
    const integration = { ...row().integration, providerIdentifier: 'instagram' };
    db.socialPost!.findMany!.mockResolvedValue([row({ integration })]);
    await expect(approvalService.agencyAction(scope, 'group-1', 'approve')).rejects.toThrow(
      'This post cannot be scheduled yet. Brand page: Instagram posts need'
    );
    db.socialPost!.findMany!.mockResolvedValue([
      row({ integration: { ...row().integration, refreshNeeded: true } }),
    ]);
    await expect(approvalService.agencyAction(scope, 'group-1', 'approve')).rejects.toThrow(
      'must be reconnected'
    );
    expect(db.socialPost!.updateMany).not.toHaveBeenCalled();
  });

  it('can take over a post that still waits for the client, but not one just decided', async () => {
    db.socialPost!.findMany!.mockResolvedValue([row({ approvalStep: 'CLIENT' })]);
    await approvalService.agencyAction(scope, 'group-1', 'approve');
    expect(written()!.data).toMatchObject({ state: 'QUEUE' });
    db.socialPost!.updateMany!.mockResolvedValue({ count: 0 });
    await expect(approvalService.agencyAction(scope, 'group-1', 'approve')).rejects.toMatchObject({
      status: 409,
    });
    expect(publishQueue.schedule).toHaveBeenCalledTimes(1);
  });
});

describe('late approval of a repeating post', () => {
  it('moves this run to a free day and remembers the planned date of the series', async () => {
    approval(true);
    db.socialRecurrence!.count!.mockResolvedValue(1);
    const post = row({ approvalStep: 'CLIENT', publishDate: past, settings: { boardId: 'b' } });
    db.socialPost!.findMany!.mockResolvedValue([post]);
    const result = await approvalService.portalDecide(session, 'group-1', 'approve', 'Great', {
      version: versionOf(post),
    });
    expect(new Date(result.publishDate!).getTime()).toBeGreaterThan(Date.now());
    const settings = db.socialPost!.update!.mock.calls.at(-1)?.[0].data.settings;
    expect(settings).toMatchObject({
      boardId: 'b',
      seriesDate: past.toISOString(),
      clientNotes: [{ text: 'Great' }],
    });
    expect(settings.clientNotes[0]).not.toHaveProperty('kind');
  });
});

describe('client says yes', () => {
  const shown = row({ approvalStep: 'CLIENT' });
  const approve = (version?: string, as = session) =>
    approvalService.portalDecide(as, 'group-1', 'approve', undefined, { version });

  beforeEach(() => approval(true));

  it.each([
    ['text', { content: 'Buy one, get two' }],
    ['first comment', { firstComment: '#ad' }],
    ['picture', { media: [{ id: 'other' }] }],
    ['time', { publishDate: new Date(future.getTime() + DAY_MS) }],
  ])('refuses the yes when the %s was changed since', async (_name, change) => {
    db.socialPost!.findMany!.mockResolvedValue([row({ approvalStep: 'CLIENT', ...change })]);
    await expect(approve(versionOf(shown))).rejects.toMatchObject({
      status: 412,
      message: 'This post was changed, please look again',
    });
    expect(db.socialPost!.updateMany).not.toHaveBeenCalled();
    expect(publishQueue.schedule).not.toHaveBeenCalled();
  });

  it('refuses a yes from a page that does not send what it shows', async () => {
    db.socialPost!.findMany!.mockResolvedValue([shown]);
    await expect(approve()).rejects.toMatchObject({ status: 412 });
  });

  it('accepts it after the same post was saved again, or got a note', async () => {
    db.socialPost!.findMany!.mockResolvedValue([
      row({
        id: 'post-2',
        approvalStep: 'CLIENT',
        settings: { clientNotes: [{ at: '2026-12-26T10:00:00.000Z', text: 'Nice' }] },
      }),
    ]);
    expect((await approve(versionOf(shown))).approvalStep).toBe('APPROVED');
    // An edit makes new rows: a yes never reaches rows that were not compared.
    expect(written()!.where).toMatchObject({ id: { in: ['post-2'] } });
  });

  it('is not given by the agency in "login as client"', async () => {
    db.socialPost!.findMany!.mockResolvedValue([shown]);
    const preview = { ...session, agencyPreview: true };
    await expect(approve(versionOf(shown), preview)).rejects.toMatchObject({ status: 403 });
    expect(db.socialPost!.updateMany).not.toHaveBeenCalled();
    approval(false);
    expect((await approve(versionOf(shown), preview)).approvalStep).toBe('APPROVED');
  });

  it('settles the change they asked for before', async () => {
    const clientNotes = [{ at: '2026-12-26T10:00:00.000Z', text: 'Other photo', kind: 'change' }];
    const post = row({ approvalStep: 'CLIENT', settings: { boardId: 'b', clientNotes } });
    db.socialPost!.findMany!.mockResolvedValue([post]);
    await approve(versionOf(post));
    expect(db.socialPost!.update!.mock.calls[0]?.[0].data.settings).toMatchObject({
      boardId: 'b',
      clientNotes: [{ text: 'Other photo', kind: 'answered' }],
    });
  });
});

describe('a post that no longer waits for the client', () => {
  const answer = (action: 'approve' | 'reject') =>
    approvalService.portalDecide(session, 'group-1', action, 'Other photo', { version: 'v' });

  beforeEach(() => approval(true));

  it('says that the team took it back, or that it has a yes already', async () => {
    await expect(answer('reject')).rejects.toMatchObject({
      status: 409,
      message: 'The team took this post back. You have nothing to do.',
    });
    expect(db.socialPost!.findFirst!.mock.calls[0]?.[0].where).toMatchObject({
      organizationId: 'org-a',
      customerId: 'client-a',
      group: 'group-1',
    });
    db.socialPost!.findFirst!.mockResolvedValueOnce({ approvalStep: 'INTERNAL' });
    await expect(answer('approve')).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining('The team is changing this post'),
    });
    db.socialPost!.findFirst!.mockResolvedValue({ approvalStep: 'APPROVED' });
    await expect(answer('approve')).rejects.toMatchObject({
      status: 409,
      message: 'This post is already approved.',
    });
  });
});

describe('client asks for a change', () => {
  it('does not take one, or a note, from the agency in "login as client"', async () => {
    db.socialPost!.findMany!.mockResolvedValue([row({ approvalStep: 'CLIENT' })]);
    const preview = { ...session, agencyPreview: true };
    // Also while the client does not approve posts: the words would still stand as theirs.
    for (const on of [true, false]) {
      approval(on);
      await expect(
        approvalService.portalDecide(preview, 'group-1', 'reject', 'Other photo')
      ).rejects.toMatchObject({ status: 403 });
      await expect(approvalService.portalAddNote(preview, 'group-1', 'Nice')).rejects.toMatchObject(
        { status: 403 }
      );
    }
    expect(db.socialPost!.updateMany).not.toHaveBeenCalled();
    expect(db.socialPost!.update).not.toHaveBeenCalled();
  });

  it('keeps which slide a change is about, and refuses a slide that is not there', async () => {
    const media = [{ id: 'a' }, { id: 'b' }];
    db.socialPost!.findMany!.mockResolvedValue([row({ approvalStep: 'CLIENT', media })]);
    const ask = (slide: number) =>
      approvalService.portalDecide(session, 'group-1', 'reject', 'Other photo', { slide });
    await expect(ask(3)).rejects.toMatchObject({ status: 400 });
    expect(db.socialPost!.updateMany).not.toHaveBeenCalled();

    await ask(2);
    // The reason on the post stays word for word the client's note: that is how it is recognised.
    expect(written()!.data).toMatchObject({ approvalStep: 'REJECTED', error: 'Other photo' });
    expect(db.socialPost!.update!.mock.calls[0]![0].data.settings.clientNotes).toMatchObject([
      { text: 'Other photo', kind: 'change', slide: 2, plannedFor: future.toISOString() },
    ]);
    await vi.waitFor(() =>
      expect(notificationService.clientDecided).toHaveBeenCalledWith(
        'org-a',
        expect.objectContaining({ reason: 'Slide 2: Other photo' })
      )
    );
  });

  it('keeps the reason as a note that survives edits', async () => {
    db.socialPost!.findMany!.mockResolvedValue([row({ approvalStep: 'CLIENT' })]);
    await approvalService.portalDecide(session, 'group-1', 'reject', 'Other photo');
    expect(written()!.data).toEqual({ approvalStep: 'REJECTED', error: 'Other photo' });
    expect(db.socialPost!.update!.mock.calls[0]?.[0].data.settings.clientNotes).toMatchObject([
      { text: 'Other photo', kind: 'change' },
    ]);
    expect(publishQueue.schedule).not.toHaveBeenCalled();
    // The client has no agency login, so the log needs the organization of the portal session.
    expect(logAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'approval.client_reject', organizationId: 'org-a' })
    );
  });
});

describe('portalApproveMany', () => {
  /** Only these groups are waiting for client-a; `queued` are the dates taken on the channel. */
  function waiting(posts: Record<string, Date>) {
    const queued: Date[] = [];
    let running = 0;
    db.socialPost!.findMany!.mockImplementation(async ({ where }) => {
      if (where.state === 'QUEUE') {
        return where.parentPostId === null && where.integrationId
          ? queued.map((publishDate) => ({ publishDate }))
          : [];
      }
      expect(where).toMatchObject({
        organizationId: 'org-a',
        customerId: 'client-a',
        approvalStep: 'CLIENT',
      });
      const publishDate = posts[where.group];
      return publishDate ? [row({ group: where.group, approvalStep: 'CLIENT', publishDate })] : [];
    });
    db.socialPost!.updateMany!.mockImplementation(async ({ where, data }) => {
      running += 1;
      expect(running).toBe(1);
      await new Promise((resolve) => setTimeout(resolve, 1));
      queued.push(data.publishDate ?? posts[where.group]);
      running -= 1;
      return { count: 1 };
    });
  }

  const at = (group: string, publishDate = future) => ({
    group,
    version: versionOf(row({ publishDate })),
  });

  beforeEach(() => approval(true));

  it('refuses a post of another client and still approves the rest', async () => {
    waiting({ mine: future });
    const { results } = await approvalService.portalApproveMany(session, [
      at('theirs'),
      at('mine'),
    ]);
    expect(results).toEqual([
      { group: 'theirs', ok: false, error: expect.stringMatching(/^The team took this post back/) },
      { group: 'mine', ok: true, publishDate: future.toISOString() },
    ]);
    expect(db.socialPost!.updateMany).toHaveBeenCalledTimes(1);
  });

  it('works one after another, so late posts land on different days, and tells the team once', async () => {
    waiting({ one: past, two: past, three: past });
    const { results } = await approvalService.portalApproveMany(session, [
      at('one', past),
      at('two', past),
      at('three', past),
      at('one', past),
    ]);
    expect(results).toHaveLength(3);
    expect(new Set(results.map((result) => result.publishDate)).size).toBe(3);
    await vi.waitFor(() =>
      expect(notificationService.clientApprovedMany).toHaveBeenCalledWith('org-a', {
        customerId: session.customerId,
        customerName: 'Brand A',
        approved: 3,
      })
    );
    expect(notificationService.clientDecided).not.toHaveBeenCalled();
  });

  it('skips a post that was changed and approves the others', async () => {
    waiting({ changed: past, same: future });
    const { results } = await approvalService.portalApproveMany(session, [
      at('changed'),
      at('same'),
    ]);
    expect(results).toMatchObject([
      { group: 'changed', ok: false, error: 'This post was changed, please look again' },
      { group: 'same', ok: true },
    ]);
  });

  it('does not show an internal error to the client', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    db.socialPost!.findMany!.mockRejectedValue(new Error('db password wrong'));
    const { results } = await approvalService.portalApproveMany(session, [at('one')]);
    expect(results).toEqual([{ group: 'one', ok: false, error: 'Could not approve this post' }]);
  });
});

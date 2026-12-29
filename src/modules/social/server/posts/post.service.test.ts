import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/audit.service', () => ({ logAudit: vi.fn() }));
vi.mock('@/shared/server/client-scope', () => ({
  organizationScope: (organizationId: string) => ({ organizationId, customerIds: 'all' }),
}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialCustomer: { findMany: vi.fn().mockResolvedValue([]) },
    clientApprover: { count: vi.fn().mockResolvedValue(1) },
  },
}));
vi.mock('../portal/portal-approval-alert.service', () => ({
  portalApprovalAlertService: { notifyClientApprovalNeeded: vi.fn().mockResolvedValue(undefined) },
}));
vi.mock('../integrations/core/integration.registry', () => ({
  integrationRegistry: { get: vi.fn() },
}));
vi.mock('../integrations/integration.repository', () => ({
  integrationRepository: { findManyByIds: vi.fn() },
}));
vi.mock('../media/media.repository', () => ({ mediaRepository: { findManyByIds: vi.fn() } }));
vi.mock('../publishing/publish.queue', () => ({ publishQueue: { schedule: vi.fn() } }));
vi.mock('../tags/tag.repository', () => ({ tagRepository: { findManyByIds: vi.fn() } }));
vi.mock('../tags/tag.service', () => ({ toTagItem: vi.fn() }));
vi.mock('./post.repository', () => ({
  postRepository: {
    findGroup: vi.fn(),
    findTakenDates: vi.fn(),
    replaceGroup: vi.fn(),
    createGroup: vi.fn(),
    reschedule: vi.fn(),
    requeueFailed: vi.fn(),
  },
}));
vi.mock('./recurrence.service', () => ({
  recurrenceService: { saveForGroup: vi.fn(), getForGroup: vi.fn().mockResolvedValue(null) },
}));

import { prisma } from '@/shared/lib/prisma';
import { integrationRepository } from '../integrations/integration.repository';
import { portalApprovalAlertService } from '../portal/portal-approval-alert.service';
import { postRepository } from './post.repository';
import { postService } from './post.service';

describe('nextFreeSlot', () => {
  it('skips scheduled posts and the times that the caller gave away itself', async () => {
    vi.useFakeTimers({ now: new Date('2027-01-05T00:00:00Z') });
    vi.mocked(integrationRepository.findManyByIds).mockResolvedValue([
      { id: 'ig', postingTimes: [{ time: 600 }, { time: 660 }] },
    ] as never);
    vi.mocked(postRepository.findTakenDates).mockResolvedValue([new Date('2027-01-05T10:00:00Z')]);
    const free = async (taken?: Date[]) =>
      (await postService.nextFreeSlot('org-a', ['ig'], taken)).toISOString();
    expect(await free()).toBe('2027-01-05T11:00:00.000Z');
    expect(await free([new Date('2027-01-05T11:00:00Z')])).toBe('2027-01-06T10:00:00.000Z');
    vi.useRealTimers();
  });
});

describe('editing a draft', () => {
  it('keeps its media brief and its place in internal review', async () => {
    const integration = {
      id: 'ig',
      name: 'Insta',
      picture: null,
      providerIdentifier: 'instagram',
      customerId: 'client-a',
    };
    vi.mocked(postRepository.findGroup).mockResolvedValue([
      {
        id: 'post-1',
        integrationId: 'ig',
        parentPostId: null,
        state: 'DRAFT',
        approvalStep: 'INTERNAL',
        publishDate: new Date('2027-01-05T05:30:00Z'),
        content: 'Hello',
        description: 'A cup of tea',
        firstComment: null,
        media: [],
        delay: 0,
        tags: [],
        creationMethod: 'WEB',
        createdAt: new Date('2026-12-20T05:30:00Z'),
        customer: null,
        integration,
      },
    ] as never);
    vi.mocked(integrationRepository.findManyByIds).mockResolvedValue([integration] as never);

    await postService.update({ organizationId: 'org-a', customerIds: ['client-a'] }, 'group-1', {
      type: 'draft',
      date: '2027-01-05T05:30:00Z',
      tagIds: [],
      posts: [{ integrationId: 'ig', values: [{ content: 'New text', mediaIds: [], delay: 0 }] }],
    });

    expect(postRepository.replaceGroup).toHaveBeenCalledWith(
      expect.objectContaining({
        state: 'DRAFT',
        approvalStep: 'INTERNAL',
        description: 'A cup of tea',
      })
    );
  });
});

describe('scheduling for a client who approves posts', () => {
  const scope = { organizationId: 'org-a', customerIds: 'all' as const };
  const channel = (id: string, customerId: string | null) => ({
    id,
    name: id,
    picture: null,
    providerIdentifier: 'linkedin',
    customerId,
    disabled: false,
    refreshNeeded: false,
  });
  const LI = channel('li', 'client-a');
  const body = (type: 'schedule' | 'now' | 'draft', content = 'Hello', date = '2099-01-05') => ({
    type,
    date: `${date}T05:30:00Z`,
    tagIds: [],
    posts: [{ integrationId: 'li', values: [{ content, mediaIds: [], delay: 0 }] }],
  });
  const SINCE = new Date('2026-12-26T10:00:00Z');
  const BEFORE = new Date('2026-12-26T09:00:00Z');
  const AFTER = new Date('2026-12-26T11:00:00Z');
  const existing = (state: string, approvalStep: string | null, createdAt = AFTER) =>
    vi.mocked(postRepository.findGroup).mockResolvedValue([
      {
        id: 'post-1',
        integrationId: 'li',
        customerId: 'client-a',
        parentPostId: null,
        state,
        approvalStep,
        publishDate: new Date('2099-01-04T05:30:00Z'),
        content: 'Hello',
        description: null,
        firstComment: null,
        settings: {},
        media: [],
        delay: 0,
        tags: [],
        creationMethod: 'WEB',
        createdAt,
        customer: { clientApprovalSince: SINCE },
        integration: LI,
      },
    ] as never);
  const saved = () => vi.mocked(postRepository.createGroup).mock.calls[0]?.[0];
  const replaced = () => vi.mocked(postRepository.replaceGroup).mock.calls[0]?.[0];
  const alert = portalApprovalAlertService.notifyClientApprovalNeeded;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(prisma.socialCustomer.findMany).mockResolvedValue([
      { id: 'client-a', name: 'Brand A' },
    ] as never);
    vi.mocked(prisma.clientApprover.count).mockResolvedValue(1);
    vi.mocked(integrationRepository.findManyByIds).mockResolvedValue([LI] as never);
    vi.mocked(postRepository.findGroup).mockResolvedValue([]);
  });

  it.each(['schedule', 'now'] as const)(
    '"%s" sends a new post to the client instead',
    async (type) => {
      const result = await postService.create(scope, body(type));
      expect(saved()).toMatchObject({ state: 'DRAFT', approvalStep: 'CLIENT' });
      expect(result.approvalStep).toBe('CLIENT');
      expect(prisma.socialCustomer.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            organizationId: 'org-a',
            clientApprovalSince: { not: null },
          }),
        })
      );
      await vi.waitFor(() => expect(alert).toHaveBeenCalledWith('org-a', 'client-a'));
    }
  );

  it('schedules as before when the client does not approve posts', async () => {
    vi.mocked(prisma.socialCustomer.findMany).mockResolvedValue([]);
    await postService.create(scope, body('schedule'));
    expect(saved()).toMatchObject({ state: 'QUEUE' });
    expect(saved()?.approvalStep).toBeUndefined();
    expect(alert).not.toHaveBeenCalled();
  });

  it('refuses when nobody could approve, or when the post also belongs to another client', async () => {
    vi.mocked(prisma.clientApprover.count).mockResolvedValueOnce(0);
    await expect(postService.create(scope, body('schedule'))).rejects.toThrow(
      'no active portal login'
    );
    vi.mocked(integrationRepository.findManyByIds).mockResolvedValue([
      LI,
      channel('li-b', 'client-b'),
    ] as never);
    await expect(postService.create(scope, body('schedule'))).rejects.toThrow(
      'Make a separate post for each client'
    );
    expect(postRepository.createGroup).not.toHaveBeenCalled();
  });

  it('puts an RSS post at the client step without a message, or in review when nobody can answer', async () => {
    await postService.create(scope, body('now'), 'AUTOPOST');
    expect(saved()).toMatchObject({ state: 'DRAFT', approvalStep: 'CLIENT' });
    vi.mocked(postRepository.createGroup).mockClear();
    vi.mocked(prisma.clientApprover.count).mockResolvedValueOnce(0);
    await postService.create(scope, body('now'), 'AUTOPOST');
    expect(saved()).toMatchObject({ state: 'DRAFT', approvalStep: 'INTERNAL' });
    expect(alert).not.toHaveBeenCalled();
  });

  it('keeps an RSS post the channel would refuse away from the client', async () => {
    vi.mocked(integrationRepository.findManyByIds).mockResolvedValue([
      { ...LI, providerIdentifier: 'instagram' },
    ] as never);
    await postService.create(scope, body('now'), 'AUTOPOST');
    expect(saved()).toMatchObject({ state: 'DRAFT', approvalStep: 'INTERNAL' });
  });

  it('asks again when the text of an approved post changes', async () => {
    existing('QUEUE', 'APPROVED');
    await postService.update(scope, 'group-1', body('schedule', 'New text'));
    expect(replaced()).toMatchObject({ state: 'DRAFT', approvalStep: 'CLIENT' });
    await vi.waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
  });

  it('keeps the approval when only the date changes', async () => {
    existing('QUEUE', 'APPROVED');
    await postService.update(scope, 'group-1', body('schedule', 'Hello', '2099-02-01'));
    expect(replaced()).toMatchObject({ state: 'QUEUE', approvalStep: 'APPROVED' });
    expect(alert).not.toHaveBeenCalled();
  });

  it('does not alert the client twice about the same waiting post', async () => {
    existing('DRAFT', 'CLIENT');
    await postService.update(scope, 'group-1', body('schedule', 'Hello', '2099-02-01'));
    expect(replaced()).toMatchObject({ state: 'DRAFT', approvalStep: 'CLIENT' });
    expect(alert).not.toHaveBeenCalled();
  });

  it.each(['QUEUE', 'ERROR'])(
    'keeps the plan of a %s post from before the switch when only the date changes, like a drag',
    async (state) => {
      existing(state, null, BEFORE);
      const { agreed } = await postService.getGroup(scope, 'group-1');
      expect(agreed).toBe(true);
      await postService.update(scope, 'group-1', body('schedule', 'Hello', '2099-02-01'));
      // The new rows keep the old date, so the last check before publishing lets them go too.
      expect(replaced()).toMatchObject({ state: 'QUEUE', approvalStep: null, createdAt: [BEFORE] });
      expect(alert).not.toHaveBeenCalled();
    }
  );

  it('asks the client about a post from before the switch when its text changes', async () => {
    existing('QUEUE', null, BEFORE);
    await postService.update(scope, 'group-1', body('schedule', 'New text'));
    expect(replaced()).toMatchObject({ state: 'DRAFT', approvalStep: 'CLIENT' });
    expect(replaced()?.createdAt).toBeUndefined();
  });

  it.each([
    ['a draft from before the switch', 'DRAFT', null, BEFORE],
    ['a post that got into the queue without a yes', 'QUEUE', null, AFTER],
  ])('sends %s to the client', async (_name, state, step, createdAt) => {
    existing(state, step, createdAt);
    expect((await postService.getGroup(scope, 'group-1')).agreed).toBe(false);
    await postService.update(scope, 'group-1', body('schedule'));
    expect(replaced()).toMatchObject({ state: 'DRAFT', approvalStep: 'CLIENT' });
  });

  it('edits as before when the switch is off', async () => {
    vi.mocked(prisma.socialCustomer.findMany).mockResolvedValue([]);
    existing('QUEUE', null, BEFORE);
    await postService.update(scope, 'group-1', body('schedule', 'New text'));
    expect(replaced()).toMatchObject({ state: 'QUEUE', approvalStep: null });
    expect(replaced()?.createdAt).toBeUndefined();
  });
});

describe('a post with an open [HOLD]', () => {
  const scope = { organizationId: 'org-a', customerIds: 'all' as const };
  const message = expect.stringContaining('Finish the [HOLD] part first');
  const text = '[HOLD: price] Now cheaper';
  const body = (type: 'schedule' | 'now' | 'draft', firstComment?: string) => ({
    type,
    date: '2099-01-05T05:30:00Z',
    tagIds: [],
    posts: [
      {
        integrationId: 'li',
        firstComment,
        values: [{ content: firstComment ? 'Hello' : text, mediaIds: [], delay: 0 }],
      },
    ],
  });
  const existing = (state: string) =>
    vi.mocked(postRepository.findGroup).mockResolvedValue([
      {
        id: 'post-1',
        integrationId: 'li',
        parentPostId: null,
        state,
        approvalStep: 'INTERNAL',
        publishDate: new Date('2099-01-04T05:30:00Z'),
        content: text,
        firstComment: null,
        settings: {},
        media: [],
        tags: [],
        creationMethod: 'AI',
        createdAt: new Date('2026-12-26T09:00:00Z'),
        customer: null,
        integration: { id: 'li', name: 'li', providerIdentifier: 'linkedin' },
      },
    ] as never);

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(prisma.socialCustomer.findMany).mockResolvedValue([]);
    vi.mocked(integrationRepository.findManyByIds).mockResolvedValue([
      { id: 'li', name: 'li', providerIdentifier: 'linkedin', customerId: 'client-a' },
    ] as never);
    vi.mocked(postRepository.findGroup).mockResolvedValue([]);
  });

  it.each([body('schedule'), body('now'), body('schedule', '[HOLD: link]')])(
    'cannot be scheduled or posted from the composer or the API',
    async (post) => {
      await expect(postService.create(scope, post)).rejects.toMatchObject({ status: 400, message });
      await expect(postService.create(scope, post, 'API')).rejects.toMatchObject({ message });
      existing('DRAFT');
      await expect(postService.update(scope, 'group-1', post)).rejects.toMatchObject({ message });
      expect(postRepository.createGroup).not.toHaveBeenCalled();
      expect(postRepository.replaceGroup).not.toHaveBeenCalled();
    }
  );

  it('can be made, edited and moved as a draft', async () => {
    await postService.create(scope, body('draft'));
    existing('DRAFT');
    await postService.update(scope, 'group-1', body('draft'));
    await postService.reschedule(scope, 'group-1', { date: '2099-01-06T05:30:00Z' });
    expect(postRepository.createGroup).toHaveBeenCalledTimes(1);
    expect(postRepository.replaceGroup).toHaveBeenCalledTimes(1);
    expect(postRepository.reschedule).toHaveBeenCalledTimes(1);
  });

  it('becomes a draft for the agency when a feed makes it', async () => {
    await postService.create(scope, body('now'), 'AUTOPOST');
    expect(vi.mocked(postRepository.createGroup).mock.calls[0]![0]).toMatchObject({
      state: 'DRAFT',
      approvalStep: 'INTERNAL',
    });
  });

  it('is not queued again after it failed', async () => {
    existing('ERROR');
    await expect(postService.retryFailed(scope, 'group-1')).rejects.toMatchObject({ message });
    await expect(
      postService.reschedule(scope, 'group-1', { date: '2099-01-06T05:30:00Z' })
    ).rejects.toMatchObject({ message });
    expect(postRepository.requeueFailed).not.toHaveBeenCalled();
    expect(postRepository.reschedule).not.toHaveBeenCalled();
  });
});

describe('creating a post', () => {
  it.each(['draft', 'schedule'] as const)(
    'refuses a %s on a channel outside the scope',
    async (type) => {
      vi.mocked(integrationRepository.findManyByIds).mockResolvedValue([
        { id: 'fb', name: 'Page', providerIdentifier: 'facebook', customerId: 'client-b' },
      ] as never);
      await expect(
        postService.create(
          { organizationId: 'org-a', customerIds: ['client-a'] },
          {
            type,
            date: '2030-01-05T05:30:00Z',
            tagIds: [],
            posts: [
              { integrationId: 'fb', values: [{ content: 'Hello', mediaIds: [], delay: 0 }] },
            ],
          }
        )
      ).rejects.toMatchObject({ status: 404 });
      expect(postRepository.createGroup).not.toHaveBeenCalled();
    }
  );
});

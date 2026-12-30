import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialLead: { groupBy: vi.fn() },
    socialChatAssignSettings: {
      findUnique: vi.fn(async () => ({ autoAssign: true, ownOnly: false })),
    },
  },
}));
vi.mock('../inbox/inbox-members', () => ({
  listLeadMembers: vi.fn(async () => [{ id: 'user-1', name: 'Asha' }]),
}));
vi.mock('../inbox/inbox.service', () => ({ inboxService: { listLeads: vi.fn() } }));

import { prisma } from '@/shared/lib/prisma';
import { leadBoardQuerySchema } from '../inbox/inbox.schema';
import { inboxService } from '../inbox/inbox.service';
import { leadBoardService } from './lead-board.service';
import { listLeadMembers } from '../inbox/inbox-members';
import { leadWhere } from './lead-filter';

const groupBy = vi.mocked(prisma.socialLead.groupBy) as unknown as ReturnType<typeof vi.fn>;
const listLeads = vi.mocked(inboxService.listLeads);
const scope = { organizationId: 'org-a', customerIds: ['client-a'] };
const inScope = { organizationId: 'org-a', customerId: { in: ['client-a'] } };

beforeEach(() => {
  vi.clearAllMocks();
  groupBy
    .mockResolvedValueOnce([
      { stage: 'new', _count: { _all: 109 } },
      { stage: 'won', _count: { _all: 171 } },
    ])
    .mockResolvedValueOnce([{ source: 'facebook' }, { source: 'website' }]);
});

describe('leads board', () => {
  it('counts every lead of a stage, not only the ones of this page', async () => {
    listLeads.mockResolvedValue(Array.from({ length: 200 }, () => ({})) as never);
    const board = await leadBoardService.get(scope, {});
    expect(board).toMatchObject({
      more: true,
      counts: { new: 109, won: 171 },
      sources: ['facebook', 'website'],
      team: [{ id: 'user-1', name: 'Asha' }],
    });
    expect(listLeadMembers).toHaveBeenCalledWith('org-a', 'client-a');
    expect(groupBy.mock.calls.map(([args]) => args.where)).toEqual([
      { AND: [inScope] },
      { AND: [inScope] },
    ]);
  });

  it('names no team where chats are not shared out', async () => {
    listLeads.mockResolvedValue([]);
    vi.mocked(prisma.socialChatAssignSettings.findUnique).mockResolvedValueOnce(null);
    expect((await leadBoardService.get(scope, {})).team).toEqual([]);
  });

  it('an alert opens one lead', () => {
    expect(leadBoardQuerySchema.parse({ id: 'lead-1' })).toEqual({ id: 'lead-1' });
    expect(leadWhere(scope, { id: 'lead-1' })).toEqual({ AND: [inScope, { id: 'lead-1' }] });
  });

  it('counts and lists with the same filters, and goes on after the last lead', async () => {
    listLeads.mockResolvedValue([]);
    const query = leadBoardQuerySchema.parse({
      stage: 'won',
      source: 'facebook',
      formId: 'f1',
      search: '98765 43210',
      before: '2027-01-01T00:00:00.000Z',
      beforeId: 'x',
    });
    expect(await leadBoardService.get(scope, query)).toMatchObject({ more: false });
    const filter = { stage: 'won', source: 'facebook', formId: 'f1', search: '98765 43210' };
    expect(listLeads).toHaveBeenCalledWith(scope, {
      ...filter,
      before: { createdAt: new Date('2027-01-01T00:00:00Z'), id: 'x' },
      withAnswers: true,
    });
    expect(groupBy.mock.calls[0][0].where).toEqual(leadWhere(scope, filter));
  });

  it('a search keeps the scope and the form filter', () => {
    expect(leadWhere(scope, { formId: 'f1', search: '98765 43210' })).toEqual({
      AND: [
        inScope,
        {
          OR: [{ formId: 'f1' }, { formId: null, payload: { path: '$.form_id', equals: 'f1' } }],
          AND: [
            {
              OR: [
                { name: { contains: '98765 43210' } },
                { email: { contains: '98765 43210' } },
                { phone: { contains: '98765 43210' } },
                { phone: { contains: '9876543210' } },
                { waId: { contains: '9876543210' } },
              ],
            },
          ],
        },
      ],
    });
  });

  it('takes "unassigned" as nobody, and refuses an unknown stage', () => {
    expect(leadBoardQuerySchema.parse({ assigneeId: 'unassigned' })).toEqual({ assigneeId: null });
    expect(leadBoardQuerySchema.parse({})).toEqual({});
    expect(leadBoardQuerySchema.safeParse({ stage: 'sold' }).success).toBe(false);
  });
});

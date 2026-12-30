import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: { socialChatAssignSettings: { findUnique: vi.fn() }, user: { findFirst: vi.fn() } },
}));
vi.mock('./notification.service', () => ({ notificationService: { create: vi.fn() } }));

import { prisma } from '@/shared/lib/prisma';
import { alertAboutChat, alertNewLead } from './chat-alert';
import { notificationService } from './notification.service';

const settings = vi.mocked(prisma.socialChatAssignSettings.findUnique);
const member = vi.mocked(prisma.user.findFirst);
const create = vi.mocked(notificationService.create);
const input = { organizationId: 'org', customerId: 'c1', type: 'alert' as const, content: 'Late' };
const switches = (over: object) =>
  settings.mockResolvedValue({
    ownOnly: true,
    autoAssign: false,
    membersSeeUnassigned: false,
    ...over,
  } as never);
const sent = () => create.mock.calls.map(([alert]) => alert);

beforeEach(() => {
  vi.resetAllMocks();
  member.mockResolvedValue({ id: 'asha' } as never);
});

describe('who hears about a chat', () => {
  it('the whole team without the switch, as before', async () => {
    settings.mockResolvedValue(null);
    await alertAboutChat(input, { assigneeId: 'asha' });
    expect(sent()).toEqual([input]);
  });

  it('owners, admins and the person who has it with the switch', async () => {
    switches({});
    await alertAboutChat(input, { assigneeId: 'asha' });
    expect(sent()).toEqual([
      { ...input, adminOnly: true },
      { ...input, recipientUserId: 'asha', email: false },
    ]);
  });

  it('an admin who has it hears once', async () => {
    switches({});
    member.mockResolvedValue(null);
    await alertAboutChat(input, { assigneeId: 'boss' });
    expect(sent()).toEqual([{ ...input, adminOnly: true }]);
  });

  it('the whole team about a chat of nobody, only where members see those', async () => {
    switches({});
    await alertAboutChat(input, {});
    switches({ membersSeeUnassigned: true });
    await alertAboutChat(input, {});
    switches({ membersSeeUnassigned: true, autoAssign: true });
    await alertAboutChat(input, { isNew: true });
    expect(sent()).toEqual([
      { ...input, adminOnly: true },
      input,
      // It is shared out right now, and whoever gets it is told.
      { ...input, adminOnly: true },
    ]);
  });

  it('everyone about a public comment', async () => {
    switches({});
    await alertAboutChat(input, { assigneeId: 'asha', isComment: true });
    expect(sent()).toEqual([input]);
  });

  it('a new lead links to that lead', async () => {
    switches({});
    await alertNewLead('org', 'c1', 'facebook', 'lead-1');
    expect(sent()).toMatchObject([
      { adminOnly: true, link: '/dashboard/social/leads?lead=lead-1' },
    ]);
  });
});

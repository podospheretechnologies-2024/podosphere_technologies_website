import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/access', () => ({ getAccess: vi.fn() }));
vi.mock('./inbox-auto.service', () => ({ inboxAutoService: { preview: vi.fn() } }));

const customer = vi.fn();
const settingsFind = vi.fn();
const settingsUpsert = vi.fn();
const ruleFindMany = vi.fn();
const ruleFindFirst = vi.fn();
const ruleUpdate = vi.fn();
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialCustomer: { findFirst: (...a: unknown[]) => customer(...a) },
    socialInboxAutoSettings: {
      findFirst: (...a: unknown[]) => settingsFind(...a),
      upsert: (...a: unknown[]) => settingsUpsert(...a),
    },
    socialInboxAutoRule: {
      findMany: (...a: unknown[]) => ruleFindMany(...a),
      findFirst: (...a: unknown[]) => ruleFindFirst(...a),
      update: (...a: unknown[]) => ruleUpdate(...a),
    },
    user: { findFirst: vi.fn().mockResolvedValue(null) },
  },
}));

import { INBOX_AUTO_DEFAULTS } from '../../config/inbox';
import { inboxAutoAdminService, requireAutoOwner } from './inbox-auto-admin.service';
import { toAutoSettings } from './inbox-auto.repository';
import { saveInboxAutoRuleSchema, saveInboxAutoSettingsSchema } from './inbox-auto.schema';

const owner = { organizationId: 'org-1', customerId: 'client-1' };
const body = saveInboxAutoSettingsSchema.parse(toAutoSettings(null));
const rule = {
  name: 'Price',
  active: true,
  source: 'both',
  platform: null,
  trigger: 'keyword',
  keywords: ['price'],
  when: 'always',
  replyWith: 'text',
  commentText: null,
  dmText: 'Our prices',
  aiNotes: null,
  handOver: false,
  priority: 100,
};

beforeEach(() => {
  vi.clearAllMocks();
  settingsFind.mockResolvedValue(null);
  settingsUpsert.mockImplementation(async ({ create }) => create);
  ruleFindMany.mockResolvedValue([rule]);
});

describe('auto reply settings', () => {
  it('are off until an admin switches them on', () => {
    expect(toAutoSettings(null).enabled).toBe(false);
    expect(INBOX_AUTO_DEFAULTS).not.toHaveProperty('enabled');
  });

  it('record who switched them on, for this client only', async () => {
    const result = await inboxAutoAdminService.saveSettings(
      owner,
      { ...body, enabled: true },
      'user-1'
    );
    expect(result.switched).toBe('on');
    const { where, create } = settingsUpsert.mock.calls[0][0];
    expect(where).toEqual({ customerId: 'client-1', organizationId: 'org-1' });
    expect(create).toMatchObject({ ...owner, enabled: true, enabledById: 'user-1' });
  });

  it('cannot be switched on without a rule', async () => {
    ruleFindMany.mockResolvedValue([]);
    await expect(
      inboxAutoAdminService.saveSettings(owner, { ...body, enabled: true }, 'user-1')
    ).rejects.toThrow('Add a rule');
    expect(settingsUpsert).not.toHaveBeenCalled();
  });

  it('refuse an assignee from another workspace', async () => {
    await expect(
      inboxAutoAdminService.saveSettings(owner, { ...body, assigneeId: 'user-x' }, 'user-1')
    ).rejects.toThrow('not a member');
  });

  it('can still be switched off when the saved person has left', async () => {
    settingsFind.mockResolvedValue({ ...toAutoSettings(null), enabled: true, assigneeId: 'gone' });
    const off = { ...body, enabled: false, assigneeId: 'gone' };
    const result = await inboxAutoAdminService.saveSettings(owner, off, 'user-1');
    expect(result.switched).toBe('off');
  });

  it('need one picked client of this workspace', async () => {
    await expect(requireAutoOwner({ organizationId: 'org-1', customerIds: 'all' })).rejects.toThrow(
      'Pick one client'
    );
    customer.mockResolvedValue(null);
    await expect(
      requireAutoOwner({ organizationId: 'org-1', customerIds: ['client-of-other-org'] })
    ).rejects.toThrow('Client not found');
    expect(customer.mock.calls[0][0].where).toMatchObject({ organizationId: 'org-1' });
  });
});

describe('auto reply rules', () => {
  it("cannot be changed through another client's id", async () => {
    ruleFindFirst.mockResolvedValue(null);
    await expect(
      inboxAutoAdminService.updateRule(owner, 'rule-of-b', saveInboxAutoRuleSchema.parse(rule))
    ).rejects.toThrow('Rule not found');
    await expect(inboxAutoAdminService.removeRule(owner, 'rule-of-b')).rejects.toThrow();
    expect(ruleFindFirst.mock.calls[0][0].where).toMatchObject(owner);
    expect(ruleUpdate).not.toHaveBeenCalled();
  });

  it.each([
    ['a keyword rule without keywords', { keywords: [] }, 'keyword'],
    ['a greeting on comments', { trigger: 'first_message', source: 'comment' }, 'direct messages'],
    ['a message rule without a message', { dmText: ' ' }, 'direct message'],
    ['a comment rule with nothing to say', { source: 'comment', dmText: null }, 'comment reply'],
    ['a Hindi message over the Instagram limit', { dmText: 'क'.repeat(400) }, 'too long'],
  ])('reject %s', (_name, over, message) => {
    const result = saveInboxAutoRuleSchema.safeParse({ ...rule, ...over });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.message).join()).toContain(message);
  });
});

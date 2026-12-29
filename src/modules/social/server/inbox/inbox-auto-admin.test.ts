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
const ruleCreate = vi.fn();
const channelFindMany = vi.fn();
const syncedFindMany = vi.fn();
const ownFindMany = vi.fn();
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
      create: (...a: unknown[]) => ruleCreate(...a),
      count: vi.fn().mockResolvedValue(0),
    },
    socialIntegration: { findMany: (...a: unknown[]) => channelFindMany(...a) },
    socialExternalPost: { findMany: (...a: unknown[]) => syncedFindMany(...a) },
    socialPost: { findMany: (...a: unknown[]) => ownFindMany(...a) },
    user: { findFirst: vi.fn().mockResolvedValue(null) },
  },
}));

import { INBOX_AUTO_DEFAULTS } from '../../config/inbox';
import { inboxAutoAdminService, requireAutoOwner } from './inbox-auto-admin.service';
import { listAutoPosts } from './inbox-auto.posts';
import { toAutoSettings } from './inbox-auto.repository';
import { saveInboxAutoRuleSchema, saveInboxAutoSettingsSchema } from './inbox-auto.schema';

const owner = { organizationId: 'org-1', customerId: 'client-1' };
const body = saveInboxAutoSettingsSchema.parse(toAutoSettings(null));
const rule = {
  name: 'Price',
  active: true,
  source: 'both',
  platform: null,
  postExternalId: null,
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
  channelFindMany.mockResolvedValue([
    { id: 'ig', providerIdentifier: 'instagram' },
    { id: 'fb', providerIdentifier: 'facebook' },
  ]);
  syncedFindMany.mockResolvedValue([]);
  ownFindMany.mockResolvedValue([]);
  ruleCreate.mockImplementation(async ({ data }) => data);
  ruleUpdate.mockImplementation(async ({ data }) => data);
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
    ['a rule for one post on messages', { postExternalId: 'p7' }, 'comments only'],
    ['a comment rule with nothing to say', { source: 'comment', dmText: null }, 'comment reply'],
    ['a Hindi message over the Instagram limit', { dmText: 'क'.repeat(400) }, 'too long'],
  ])('reject %s', (_name, over, message) => {
    const result = saveInboxAutoRuleSchema.safeParse({ ...rule, ...over });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.message).join()).toContain(message);
  });
});

describe('rules for one post', () => {
  const demo = { ...rule, source: 'comment', postExternalId: 'page_7' };
  const synced = (over = {}) => ({
    externalId: 'page_7',
    integrationId: 'fb',
    caption: 'Comment DEMO',
    publishedAt: new Date('2026-12-20T10:00:00Z'),
    thumbnailUrl: null,
    ...over,
  });

  it("take only a post of the client's own accounts, and its platform", async () => {
    const input = saveInboxAutoRuleSchema.parse(demo);
    await expect(inboxAutoAdminService.createRule(owner, input)).rejects.toThrow(
      'Pick a published'
    );
    expect(ruleCreate).not.toHaveBeenCalled();
    expect(channelFindMany.mock.calls[0][0].where).toMatchObject(owner);
    expect(syncedFindMany.mock.calls[0][0].where.integrationId).toEqual({ in: ['ig', 'fb'] });

    syncedFindMany.mockResolvedValue([synced()]);
    expect(await inboxAutoAdminService.createRule(owner, input)).toMatchObject({
      postExternalId: 'page_7',
      platform: 'facebook',
    });
  });

  it('can still be switched off when the post is no longer stored', async () => {
    ruleFindFirst.mockResolvedValue({ ...demo, id: 'r1', platform: 'facebook' });
    const input = saveInboxAutoRuleSchema.parse({ ...demo, active: false });
    await inboxAutoAdminService.updateRule(owner, 'r1', input);
    expect(ruleUpdate.mock.calls[0][0].data).toMatchObject({
      active: false,
      postExternalId: 'page_7',
      platform: 'facebook',
    });
  });

  it('offer the posts Meta reports and what was published here since', async () => {
    const channels = [
      { id: 'ig', providerIdentifier: 'instagram' },
      { id: 'fb', providerIdentifier: 'facebook' },
    ];
    const image = { type: 'image', url: 'https://cdn.example.com/a.jpg' };
    const own = (releaseId: string, over = {}) => ({
      releaseId,
      integrationId: 'ig',
      content: 'New  post',
      publishDate: new Date('2026-12-26T10:00:00Z'),
      media: [image],
      ...over,
    });
    syncedFindMany.mockImplementation(async ({ where }) =>
      where.externalId ? [synced({ externalId: 'page_1' })] : [synced()]
    );
    ownFindMany.mockResolvedValue([
      own('ig-9'),
      own('page_7', { integrationId: 'fb' }),
      own('ig-story', { media: [{ ...image, format: 'story' }] }),
      // A video id: comments name another id, which only the sync knows.
      own('12345', { integrationId: 'fb' }),
    ]);
    const posts = await listAutoPosts(channels, ['page_1']);
    expect(posts.map((post) => post.externalId).sort()).toEqual(['ig-9', 'page_1', 'page_7']);
    expect(posts[0]).toEqual({
      externalId: 'ig-9',
      platform: 'instagram',
      publishedAt: '2026-12-26T10:00:00.000Z',
      text: 'New post',
      thumbnailUrl: image.url,
    });
    // Meta's caption wins, our picture fills the gap.
    expect(posts.find((post) => post.externalId === 'page_7')).toMatchObject({
      platform: 'facebook',
      text: 'Comment DEMO',
      thumbnailUrl: image.url,
    });
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const db = vi.hoisted(() => ({
  socialCustomer: { findFirst: vi.fn() },
  socialWebsiteChannel: {
    findMany: vi.fn(),
    findFirst: vi.fn(),
    count: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  },
  socialInboxThread: { findFirst: vi.fn(), deleteMany: vi.fn() },
}));
vi.mock('@/shared/lib/prisma', () => ({ prisma: db }));
vi.mock('@/shared/server/audit.service', () => ({ logAudit: vi.fn() }));
vi.mock('../inbox/inbox-auto.service', () => ({ inboxAutoService: {} }));
const access = vi.hoisted(() => ({ role: 'ADMIN', client: 'client-1' as string | null }));
vi.mock('@/shared/server/access', async () => {
  const { HttpError } = await import('@/shared/server/http-error');
  const getAccess = async () => ({ role: access.role, user: { id: 'user-1' } });
  return {
    getAccess,
    requireRole: async () => {
      if (access.role === 'MEMBER') throw new HttpError(403, 'No');
      return getAccess();
    },
  };
});
vi.mock('@/shared/server/client-scope', async (original) => ({
  ...(await original<typeof import('@/shared/server/client-scope')>()),
  getClientScope: async () => ({
    organizationId: 'org-1',
    customerIds: access.client ? [access.client] : 'all',
  }),
}));

import type { NextRequest } from 'next/server';
import { DELETE as REMOVE, PATCH } from '@/app/api/social/website-chat/[id]/route';
import { POST as NEW_KEY } from '@/app/api/social/website-chat/[id]/key/route';
import { GET, POST } from '@/app/api/social/website-chat/route';
import { DELETE as DELETE_CHAT } from '@/app/api/social/inbox/[id]/visitor/route';
import { logAudit } from '@/shared/server/audit.service';
import { hashApiToken } from '../api-clients/api-key';

const URL_BASE = 'https://social.example.com/api/social/website-chat';
const ctx = { params: Promise.resolve({ id: 'channel-1' }) };
const withBody = (body: object) =>
  new Request(URL_BASE, { method: 'POST', body: JSON.stringify(body) }) as NextRequest;
const SITE = { name: 'Main site', siteUrl: 'https://www.example.com/' };
const row = {
  id: 'channel-1',
  organizationId: 'org-1',
  customerId: 'client-1',
  name: 'Main site',
  siteUrl: 'https://www.example.com',
  keyHash: 'stored-hash',
  keyPrefix: 'wsk_abcdefgh',
  active: true,
  createdAt: new Date('2026-12-26T10:00:00Z'),
  _count: { visitors: 4 },
};
const MINE = { organizationId: 'org-1', customerId: 'client-1', deletedAt: null };

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(access, { role: 'ADMIN', client: 'client-1' });
  db.socialCustomer.findFirst.mockResolvedValue({ name: 'Client' });
  db.socialWebsiteChannel.findMany.mockResolvedValue([row]);
  db.socialWebsiteChannel.findFirst.mockResolvedValue({ id: row.id });
  db.socialWebsiteChannel.count.mockResolvedValue(0);
  for (const write of ['create', 'update'] as const) {
    db.socialWebsiteChannel[write].mockImplementation(async ({ data }) => ({ ...row, ...data }));
  }
});

describe('website channels', () => {
  it("lists the picked client's websites without the key or its hash", async () => {
    const list = await (await GET()).json();
    expect(db.socialWebsiteChannel.findMany.mock.calls[0][0].where).toEqual(MINE);
    expect(list).toMatchObject({ canEdit: true, channels: [{ id: 'channel-1', recentChats: 4 }] });
    expect(JSON.stringify(list)).not.toMatch(/keyHash|stored-hash|"key"/);
  });

  it('lists nothing while no single client is picked', async () => {
    access.client = null;
    expect(await (await GET()).json()).toEqual({ canEdit: false, channels: [] });
    expect((await POST(withBody(SITE))).status).toBe(400);
  });

  it('lets a member look but not change anything', async () => {
    access.role = 'MEMBER';
    expect(await (await GET()).json()).toMatchObject({ canEdit: false });
    const answers = [
      await POST(withBody(SITE)),
      await PATCH(withBody({ active: false }), ctx),
      await NEW_KEY(withBody({}), ctx),
      await REMOVE(withBody({}), ctx),
      await DELETE_CHAT(withBody({}), ctx),
    ];
    expect(answers.map((answer) => answer.status)).toEqual([403, 403, 403, 403, 403]);
    expect(db.socialWebsiteChannel.create).not.toHaveBeenCalled();
    expect(db.socialWebsiteChannel.update).not.toHaveBeenCalled();
    expect(db.socialInboxThread.deleteMany).not.toHaveBeenCalled();
  });

  it('shows a new key once, stores only its hash and never audits it', async () => {
    const created = await (await POST(withBody(SITE))).json();
    const { data } = db.socialWebsiteChannel.create.mock.calls[0][0];
    expect(created.key).toMatch(/^wsk_[\w-]{43}$/);
    expect(data).toMatchObject({
      customerId: 'client-1',
      siteUrl: 'https://www.example.com',
      keyHash: hashApiToken(created.key),
      keyPrefix: created.key.slice(0, 12),
    });
    expect(JSON.stringify(data)).not.toContain(created.key);

    const renewed = await (await NEW_KEY(withBody({}), ctx)).json();
    expect(renewed.key).not.toBe(created.key);
    expect(db.socialWebsiteChannel.update.mock.calls[0][0].data.keyHash).toBe(
      hashApiToken(renewed.key)
    );
    const audited = JSON.stringify(vi.mocked(logAudit).mock.calls);
    expect(audited).toContain('website_chat.key_changed');
    expect(audited).not.toContain('wsk_');
  });

  it('refuses a fourth website and an address that is not a plain https one', async () => {
    for (const siteUrl of [
      'http://www.example.com',
      'javascript:alert(1)',
      'https://user:pass@example.com',
      'https://localhost',
      'example.com',
      // Fits as typed, but not as it is stored: %E0%A4%95 for each letter.
      `https://example.com/${'क'.repeat(100)}`,
    ]) {
      expect((await POST(withBody({ ...SITE, siteUrl }))).status).toBe(400);
    }
    db.socialWebsiteChannel.count.mockResolvedValue(3);
    expect((await POST(withBody(SITE))).status).toBe(400);
    expect(db.socialWebsiteChannel.create).not.toHaveBeenCalled();
  });

  it("does not touch another client's website", async () => {
    db.socialWebsiteChannel.findFirst.mockResolvedValue(null);
    for (const call of [
      () => PATCH(withBody({ active: false }), ctx),
      () => NEW_KEY(withBody({}), ctx),
      () => REMOVE(withBody({}), ctx),
    ]) {
      expect((await call()).status).toBe(404);
    }
    expect(db.socialWebsiteChannel.findFirst.mock.calls[0][0].where).toEqual({
      id: 'channel-1',
      ...MINE,
    });
    expect(db.socialWebsiteChannel.update).not.toHaveBeenCalled();
  });

  it('switches off a website it removes', async () => {
    expect(await (await REMOVE(withBody({}), ctx)).json()).toEqual({ ok: true });
    expect(db.socialWebsiteChannel.update.mock.calls[0][0].data).toEqual({
      active: false,
      deletedAt: expect.any(Date),
    });
  });
});

describe("deleting a visitor's chat", () => {
  it('deletes a website chat inside the scope, and audits no name', async () => {
    db.socialInboxThread.findFirst.mockResolvedValue({ platform: 'website' });
    expect((await DELETE_CHAT(withBody({}), ctx)).status).toBe(200);
    expect(db.socialInboxThread.findFirst.mock.calls[0][0].where).toEqual({
      id: 'channel-1',
      organizationId: 'org-1',
      customerId: { in: ['client-1'] },
    });
    expect(db.socialInboxThread.deleteMany).toHaveBeenCalledTimes(1);
    expect(logAudit).toHaveBeenCalledWith({
      action: 'website_chat.visitor_deleted',
      targetType: 'SocialInboxThread',
      targetId: 'channel-1',
    });
  });

  it('refuses other platforms and chats outside the scope', async () => {
    db.socialInboxThread.findFirst.mockResolvedValue({ platform: 'instagram' });
    expect((await DELETE_CHAT(withBody({}), ctx)).status).toBe(400);
    db.socialInboxThread.findFirst.mockResolvedValue(null);
    expect((await DELETE_CHAT(withBody({}), ctx)).status).toBe(404);
    expect(db.socialInboxThread.deleteMany).not.toHaveBeenCalled();
  });
});

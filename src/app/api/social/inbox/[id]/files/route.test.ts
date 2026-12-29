import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({
  client: 'client-a',
  memberships: [] as { customerId: string; permissions: string[] }[],
}));
vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (name === 'podo_client' ? { value: session.client } : undefined),
  }),
  headers: async () => new Headers(),
}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: { socialClientMember: { findMany: async () => session.memberships } },
}));
vi.mock('@/modules/auth/server/session', () => ({ getCurrentUser: vi.fn() }));
vi.mock('@/modules/social/server/client-chat/chat-file.service', () => ({}));
vi.mock('@/modules/social/server/inbox/inbox.service', () => ({
  inboxService: { uploadFile: vi.fn(), reply: vi.fn() },
}));

import { getCurrentUser } from '@/modules/auth/server/session';
import { inboxService } from '@/modules/social/server/inbox/inbox.service';
import { POST as reply } from '../reply/route';
import { POST as upload } from './route';

const ctx = { params: Promise.resolve({ id: 'thread-1' }) };
const post = (body: BodyInit, headers: Record<string, string> = {}) =>
  new NextRequest('https://social.example.com/api/social/inbox/thread-1/files', {
    method: 'POST',
    body,
    headers,
  });
const sendFile = () => upload(post('%PDF-', { 'x-file-name': 'price%20list.pdf' }), ctx);
const sendReply = (body: object) => reply(post(JSON.stringify(body)), ctx);

beforeEach(() => {
  vi.clearAllMocks();
  session.client = 'client-a';
  session.memberships = [
    { customerId: 'client-a', permissions: ['view', 'inbox'] },
    { customerId: 'client-b', permissions: ['view', 'draft', 'publish'] },
  ];
  const user = { id: 'u', name: 'Riya', role: 'MEMBER', organization: { id: 'org-a' } };
  vi.mocked(getCurrentUser).mockResolvedValue(user as never);
  vi.mocked(inboxService.uploadFile).mockResolvedValue({ token: 't' } as never);
  vi.mocked(inboxService.reply).mockResolvedValue({ id: 'thread-1' } as never);
});

it('a member with the inbox right attaches and sends for that client only', async () => {
  expect((await sendFile()).status).toBe(201);
  const scope = { organizationId: 'org-a', customerIds: ['client-a'] };
  expect(inboxService.uploadFile).toHaveBeenCalledWith(
    scope,
    'thread-1',
    expect.objectContaining({ fileName: 'price list.pdf' })
  );
  expect((await sendReply({ as: 'dm', files: ['t'] })).status).toBe(200);
  expect(inboxService.reply).toHaveBeenCalledWith(scope, 'thread-1', '', {
    as: 'dm',
    senderName: 'Riya',
    files: ['t'],
  });
});

it.each([
  ['without the inbox right', 'client-b'],
  ['on a client that is not theirs', 'client-c'],
])('a member %s can do neither', async (_name, client) => {
  session.client = client;
  expect((await sendFile()).status).toBe(404);
  expect((await sendReply({ files: ['t'] })).status).toBe(404);
  expect(inboxService.uploadFile).not.toHaveBeenCalled();
  expect(inboxService.reply).not.toHaveBeenCalled();
});

it('needs a login', async () => {
  vi.mocked(getCurrentUser).mockResolvedValue(null);
  expect((await sendFile()).status).toBe(401);
});

it.each([
  [{ text: ' ' }, /required/],
  [{ text: 'Hi', files: Array(11).fill('t') }, /Up to 10 files/],
])('refuses %j', async (body, message) => {
  const answer = await sendReply(body);
  expect(answer.status).toBe(400);
  expect((await answer.json()).error).toMatch(message);
});

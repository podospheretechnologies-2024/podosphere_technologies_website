import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/access', () => ({ getAccess: vi.fn() }));
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => ({ META_GRAPH_VERSION: 'v26.0' }) }));

const threadFindFirst = vi.fn();
const threadUpdate = vi.fn();
const messageUpdateMany = vi.fn();
const integrationFindFirst = vi.fn();

vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialIntegration: { findFirst: (...args: unknown[]) => integrationFindFirst(...args) },
    socialInboxThread: {
      findFirst: (...args: unknown[]) => threadFindFirst(...args),
      update: (...args: unknown[]) => threadUpdate(...args),
    },
    socialInboxMessage: { updateMany: (...args: unknown[]) => messageUpdateMany(...args) },
  },
}));
vi.mock('../ai/claude.client', () => ({ askClaude: vi.fn(), isClaudeConfigured: () => false }));
vi.mock('../integrations/integration.service', () => ({
  integrationService: { getAccessToken: vi.fn().mockResolvedValue('token-1') },
}));
vi.mock('../notifications/notification.service', () => ({ notificationService: {} }));
vi.mock('../whatsapp/lead-whatsapp.service', () => ({ leadWhatsAppService: {} }));
vi.mock('../podocrm/podocrm-lead-sync.service', () => ({ podoCrmLeadSyncService: {} }));

import { organizationScope } from '@/shared/server/client-scope';
import { inboxService } from './inbox.service';

const COMMENT_ID = '17873440459141021';
const scope = organizationScope('org-1', 'client-1');
const fetchMock = vi.fn();

function commentThread(platform: 'instagram' | 'facebook') {
  return {
    id: 'thread-1',
    organizationId: 'org-1',
    customerId: 'client-1',
    platform,
    kind: 'comment',
    channelInternalId: 'channel-1',
    externalId: 'user-1',
    contactName: 'asha',
    lastPreview: 'Bad',
    lastMessageAt: new Date(),
    assigneeId: null,
    slaDueAt: null,
    firstResponseAt: null,
    hiddenAt: null,
    messages: [{ direction: 'inbound', externalId: COMMENT_ID }],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  fetchMock.mockImplementation(async () => new Response(JSON.stringify({ success: true })));
  vi.stubGlobal('fetch', fetchMock);
  integrationFindFirst.mockResolvedValue({ id: 'integration-1', internalId: 'channel-1' });
});

afterEach(() => vi.unstubAllGlobals());

describe('inboxService.hide', () => {
  it.each([
    ['instagram', { hide: true }],
    ['facebook', { is_hidden: true }],
  ] as const)('sends the parameter Meta expects for %s', async (platform, body) => {
    const thread = commentThread(platform);
    threadFindFirst.mockResolvedValue(thread);
    threadUpdate.mockImplementation(async ({ data }) => ({ ...thread, ...data }));

    const result = await inboxService.hide(scope, 'thread-1');

    const [url, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(url.pathname).toBe(`/v26.0/${COMMENT_ID}`);
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual(body);
    expect(result).toMatchObject({ ok: true, alreadyHidden: false });
    expect(result.hiddenAt).not.toBeNull();
  });
});

describe('inboxService.remove', () => {
  it('marks the comment, so an automatic answer that still waits is not sent', async () => {
    const thread = commentThread('facebook');
    threadFindFirst.mockResolvedValue(thread);
    threadUpdate.mockImplementation(async ({ data }) => ({ ...thread, ...data }));
    await inboxService.remove(scope, 'thread-1');
    expect(messageUpdateMany).toHaveBeenCalledWith({
      where: { threadId: 'thread-1', externalId: COMMENT_ID, hiddenAt: null },
      data: { hiddenAt: expect.any(Date) },
    });
  });
});

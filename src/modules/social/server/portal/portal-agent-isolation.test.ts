import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const { createThread, getThread, postMessage } = vi.hoisted(() => ({
  createThread: vi.fn(),
  getThread: vi.fn(),
  postMessage: vi.fn(),
}));

const {
  isClientOwnedTextConfigured,
  getPortalDisplay,
  save: saveAiSettings,
} = vi.hoisted(() => ({
  isClientOwnedTextConfigured: vi.fn(async () => true),
  getPortalDisplay: vi.fn(async () => ({
    configured: true,
    provider: 'gemini' as const,
    model: 'gemini-3-flash-preview',
    keyLast4: 'abcd',
  })),
  save: vi.fn(async () => ({})),
}));

vi.mock('../ai/agent/agent.service', () => ({
  agentService: {
    createThread,
    getThread,
    postMessage,
  },
}));

vi.mock('../ai/ai-settings.service', () => ({
  aiSettingsService: {
    isClientOwnedTextConfigured,
    getPortalDisplay,
    save: saveAiSettings,
  },
  PORTAL_AI_KEY_NEEDED: 'no key for this brand',
}));

vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialAiThread: {
      findMany: vi.fn().mockResolvedValue([]),
    },
  },
}));

import { aiSettingsService } from '../ai/ai-settings.service';
import { prisma } from '@/shared/lib/prisma';
import { portalAgentService } from './portal-agent.service';

const ORG = 'org-a';
const CLIENT_A = 'client-a';
const CLIENT_B = 'client-b';

const sessionA = {
  organizationId: ORG,
  customerId: CLIENT_A,
};

const sessionB = {
  organizationId: ORG,
  customerId: CLIENT_B,
};

type Mocked = Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const db = prisma as unknown as Mocked;

function whereOf(fn: ReturnType<typeof vi.fn>) {
  return (fn.mock.calls[0]?.[0] as { where: Record<string, unknown> }).where;
}

describe('portal agent tenant isolation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    isClientOwnedTextConfigured.mockResolvedValue(true);
    getPortalDisplay.mockResolvedValue({
      configured: true,
      provider: 'gemini',
      model: 'gemini-3-flash-preview',
      keyLast4: 'abcd',
    });
    createThread.mockResolvedValue({
      id: 'thread-a',
      organizationId: ORG,
      customerId: CLIENT_A,
      title: 'Hello',
      createdAt: '2026-11-17T00:00:00.000Z',
      updatedAt: '2026-11-17T00:00:00.000Z',
      messages: [],
      actions: [],
    });
    getThread.mockResolvedValue({
      id: 'thread-a',
      organizationId: ORG,
      customerId: CLIENT_A,
      title: 'Hello',
      createdAt: '2026-11-17T00:00:00.000Z',
      updatedAt: '2026-11-17T00:00:00.000Z',
      messages: [
        {
          id: 'msg-1',
          role: 'user',
          text: 'Hi',
          content: [],
          createdAt: '2026-11-17T00:00:00.000Z',
        },
      ],
      actions: [],
    });
    postMessage.mockResolvedValue({
      id: 'thread-a',
      organizationId: ORG,
      customerId: CLIENT_A,
      title: 'Hello',
      createdAt: '2026-11-17T00:00:00.000Z',
      updatedAt: '2026-11-17T00:01:00.000Z',
      messages: [],
      actions: [],
      configured: true,
      replyText: 'Sure',
    });
  });

  it('status requires a key saved for this client (never workspace / env)', async () => {
    await portalAgentService.status(sessionA);
    expect(aiSettingsService.isClientOwnedTextConfigured).toHaveBeenCalledWith({
      organizationId: ORG,
      customerIds: [CLIENT_A],
    });
  });

  it('provider display and save stay on the session client scope only', async () => {
    await portalAgentService.getProvider(sessionA);
    expect(aiSettingsService.getPortalDisplay).toHaveBeenCalledWith({
      organizationId: ORG,
      customerIds: [CLIENT_A],
    });

    await portalAgentService.saveProvider(sessionA, {
      provider: 'openai',
      apiKey: 'sk-client-a-only',
    });
    expect(aiSettingsService.save).toHaveBeenCalledWith(
      { organizationId: ORG, customerIds: [CLIENT_A] },
      { provider: 'openai', apiKey: 'sk-client-a-only' }
    );

    await portalAgentService.saveProvider(sessionB, {
      provider: 'gemini',
      apiKey: 'sk-client-b-only',
    });
    expect(aiSettingsService.save).toHaveBeenLastCalledWith(
      { organizationId: ORG, customerIds: [CLIENT_B] },
      { provider: 'gemini', apiKey: 'sk-client-b-only' }
    );
  });

  it('refuses chat when this client has no key (even if agency env is set)', async () => {
    isClientOwnedTextConfigured.mockResolvedValueOnce(false);
    await expect(
      portalAgentService.sendMessage(sessionA, { message: 'How are my posts?' })
    ).rejects.toThrow(/no key for this brand/);
    expect(postMessage).not.toHaveBeenCalled();
  });

  it('lists threads only for session org + client (never all-clients / null customerId)', async () => {
    await portalAgentService.listThreads(sessionA);
    expect(whereOf(db.socialAiThread.findMany)).toEqual({
      organizationId: ORG,
      customerId: CLIENT_A,
      // Not the agency's own chats about this client.
      userId: null,
    });
  });

  it('creates threads with a single-client scope from the session', async () => {
    await portalAgentService.createThread(sessionA, { title: 'Hello' });
    expect(createThread).toHaveBeenCalledWith(
      { organizationId: ORG, customerIds: [CLIENT_A] },
      { title: 'Hello', userId: null }
    );
  });

  it('loads a thread through the session client scope only', async () => {
    await portalAgentService.getThread(sessionA, 'thread-a');
    expect(getThread).toHaveBeenCalledWith(
      { organizationId: ORG, customerIds: [CLIENT_A] },
      'thread-a'
    );
  });

  it('refuses a thread whose customerId does not match the session', async () => {
    getThread.mockResolvedValueOnce({
      id: 'thread-b',
      organizationId: ORG,
      customerId: CLIENT_B,
      title: 'Secret',
      createdAt: '2026-11-17T00:00:00.000Z',
      updatedAt: '2026-11-17T00:00:00.000Z',
      messages: [],
      actions: [],
    });
    await expect(portalAgentService.getThread(sessionA, 'thread-b')).rejects.toThrow(
      /Thread not found/
    );
  });

  it("refuses the agency's own AI chat about this client", async () => {
    getThread.mockResolvedValue({
      id: 'thread-staff',
      organizationId: ORG,
      customerId: CLIENT_A,
      userId: 'user-1',
      title: 'Why did three posts fail?',
      createdAt: '2026-11-17T00:00:00.000Z',
      updatedAt: '2026-11-17T00:00:00.000Z',
      messages: [],
      actions: [],
    });
    await expect(portalAgentService.getThread(sessionA, 'thread-staff')).rejects.toThrow(
      /Thread not found/
    );
    await expect(
      portalAgentService.sendMessage(sessionA, { threadId: 'thread-staff', message: 'Hi' })
    ).rejects.toThrow(/Thread not found/);
    expect(postMessage).not.toHaveBeenCalled();
  });

  it('sends messages under portal-agent feature with forced client scope', async () => {
    await portalAgentService.sendMessage(sessionA, {
      threadId: 'thread-a',
      message: 'How are my posts?',
    });
    expect(getThread).toHaveBeenCalledWith(
      { organizationId: ORG, customerIds: [CLIENT_A] },
      'thread-a'
    );
    expect(postMessage).toHaveBeenCalledWith(
      { organizationId: ORG, customerIds: [CLIENT_A] },
      'thread-a',
      'How are my posts?',
      { feature: 'portal-agent' }
    );
  });

  it('client B cannot send into client A thread ids (scope mismatch path)', async () => {
    getThread.mockRejectedValueOnce(new Error('Thread not found'));
    await expect(
      portalAgentService.sendMessage(sessionB, {
        threadId: 'thread-a',
        message: 'leak?',
      })
    ).rejects.toThrow(/Thread not found/);
    expect(postMessage).not.toHaveBeenCalled();
  });

  it('does not expose actions or org ids in the portal thread shape', async () => {
    const thread = await portalAgentService.getThread(sessionA, 'thread-a');
    expect(thread).toEqual({
      id: 'thread-a',
      title: 'Hello',
      createdAt: '2026-11-17T00:00:00.000Z',
      updatedAt: '2026-11-17T00:00:00.000Z',
      messages: [
        {
          id: 'msg-1',
          role: 'user',
          text: 'Hi',
          createdAt: '2026-11-17T00:00:00.000Z',
        },
      ],
    });
    expect(thread).not.toHaveProperty('actions');
    expect(thread).not.toHaveProperty('organizationId');
    expect(thread).not.toHaveProperty('customerId');
  });
});

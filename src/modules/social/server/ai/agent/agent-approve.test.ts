import { beforeEach, describe, expect, it, vi } from 'vitest';

const { can } = vi.hoisted(() => ({ can: vi.fn() }));

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/access', () => ({ getAccess: async () => ({ can }) }));
vi.mock('./agent-runner', () => ({ runAgentTurn: vi.fn() }));
vi.mock('../../posts/post.service', () => ({
  postService: { create: vi.fn().mockResolvedValue({ group: 'g1' }) },
}));
vi.mock('../../inbox/inbox.service', () => ({
  inboxService: { reply: vi.fn().mockResolvedValue({ message: { id: 'm1' } }) },
}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialAiAction: {
      findFirst: vi.fn(),
      update: vi.fn(async ({ data }: { data: object }) => ({ id: 'a1', ...data })),
    },
    socialIntegration: { findFirst: async () => ({ id: 'ch-1' }) },
  },
}));

import { prisma } from '@/shared/lib/prisma';
import { inboxService } from '../../inbox/inbox.service';
import { postService } from '../../posts/post.service';
import { agentService } from './agent.service';

const scope = { organizationId: 'org-a', customerIds: ['client-a'] };
const pending = (toolName: string, payload: object) =>
  vi.mocked(prisma.socialAiAction.findFirst).mockResolvedValue({
    id: 'a1',
    toolName,
    payload,
  } as never);

describe('approving what the AI prepared', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    can.mockImplementation((right: string) => right === 'draft');
  });

  it('sends an inbox reply only with the inbox right', async () => {
    pending('reply_to_conversation', { conversationId: 't1', text: 'Hello' });
    await expect(agentService.approveAction(scope, 'a1')).rejects.toMatchObject({ status: 403 });
    expect(inboxService.reply).not.toHaveBeenCalled();
    expect(prisma.socialAiAction.update).not.toHaveBeenCalled();

    can.mockReturnValue(true);
    await agentService.approveAction(scope, 'a1');
    expect(can).toHaveBeenLastCalledWith('inbox', 'client-a');
    expect(inboxService.reply).toHaveBeenCalledWith(scope, 't1', 'Hello');
  });

  it('saves a post draft with the draft right', async () => {
    pending('create_post_draft', { content: 'New post' });
    await agentService.approveAction(scope, 'a1');
    expect(postService.create).toHaveBeenCalledTimes(1);
  });
});

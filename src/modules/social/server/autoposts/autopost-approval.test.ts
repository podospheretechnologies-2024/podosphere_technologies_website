import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/client-scope', () => ({
  organizationScope: (organizationId: string) => ({ organizationId, customerIds: 'all' }),
  singleAssignedCustomerId: vi.fn(),
}));
vi.mock('../ai/ai.service', () => ({ aiService: {} }));
vi.mock('../approvals/client-approval', () => ({ findApprovingClients: vi.fn() }));
vi.mock('../automation/automation.queue', () => ({ automationQueue: {} }));
vi.mock('../integrations/core/integration.registry', () => ({
  integrationRegistry: { get: vi.fn() },
}));
vi.mock('../integrations/integration.repository', () => ({
  integrationRepository: { findManyByIds: vi.fn() },
}));
vi.mock('../posts/post.service', () => ({ postService: { create: vi.fn() } }));
vi.mock('./autopost.repository', () => ({
  autopostRepository: { findActiveById: vi.fn(), updateLastUrl: vi.fn() },
}));
vi.mock('./rss-feed', () => ({ fetchFeed: vi.fn() }));

import { findApprovingClients } from '../approvals/client-approval';
import { integrationRepository } from '../integrations/integration.repository';
import { postService } from '../posts/post.service';
import { autopostRepository } from './autopost.repository';
import { autopostService } from './autopost.service';
import { fetchFeed } from './rss-feed';

const channel = (id: string, customerId: string | null) => ({
  id,
  customerId,
  disabled: false,
  refreshNeeded: false,
});
const madePosts = () =>
  vi.mocked(postService.create).mock.calls.map(([, body, method]) => ({
    channels: body.posts.map((post) => post.integrationId),
    method,
  }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(autopostRepository.findActiveById).mockResolvedValue({
    id: 'auto-1',
    organizationId: 'org-a',
    integrationIds: ['a1', 'b1', 'a2', 'free'],
    url: 'https://example.com/feed',
    lastUrl: 'https://example.com/old',
    onSlot: false,
    content: '{{title}}',
  } as never);
  vi.mocked(fetchFeed).mockResolvedValue({
    items: [
      { title: 'New', description: '', url: 'https://example.com/new' },
      { title: 'Old', description: '', url: 'https://example.com/old' },
    ],
  } as never);
  vi.mocked(integrationRepository.findManyByIds).mockResolvedValue([
    channel('a1', 'client-a'),
    channel('b1', 'client-b'),
    channel('a2', 'client-a'),
    channel('free', null),
  ] as never);
  vi.mocked(findApprovingClients).mockResolvedValue(new Map());
});

describe('RSS posts and client approval', () => {
  it('stay one post when no client approves posts', async () => {
    await autopostService.runScheduled('auto-1');
    expect(madePosts()).toEqual([{ channels: ['a1', 'b1', 'a2', 'free'], method: 'AUTOPOST' }]);
  });

  it('give a client who approves a post of their own, and never post an item twice', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(findApprovingClients).mockResolvedValue(
      new Map([['client-a', { id: 'client-a', name: 'Brand A' }]])
    );
    vi.mocked(postService.create)
      .mockResolvedValueOnce({ group: 'g', approvalStep: 'CLIENT' })
      .mockRejectedValueOnce(new Error('down'));
    await autopostService.runScheduled('auto-1');
    expect(madePosts().map((post) => post.channels)).toEqual([
      ['a1', 'a2'],
      ['b1', 'free'],
    ]);
    expect(autopostRepository.updateLastUrl).toHaveBeenCalledWith(
      'auto-1',
      'https://example.com/new'
    );
  });
});

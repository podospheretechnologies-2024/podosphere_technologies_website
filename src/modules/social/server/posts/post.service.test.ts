import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/audit.service', () => ({ logAudit: vi.fn() }));
vi.mock('@/shared/server/client-scope', () => ({
  organizationScope: (organizationId: string) => ({ organizationId, customerIds: 'all' }),
}));
vi.mock('../integrations/core/integration.registry', () => ({
  integrationRegistry: { get: vi.fn() },
}));
vi.mock('../integrations/integration.repository', () => ({
  integrationRepository: { findManyByIds: vi.fn() },
}));
vi.mock('../media/media.repository', () => ({ mediaRepository: { findManyByIds: vi.fn() } }));
vi.mock('../publishing/publish.queue', () => ({ publishQueue: { schedule: vi.fn() } }));
vi.mock('../tags/tag.repository', () => ({ tagRepository: { findManyByIds: vi.fn() } }));
vi.mock('../tags/tag.service', () => ({ toTagItem: vi.fn() }));
vi.mock('./post.repository', () => ({
  postRepository: { findGroup: vi.fn(), replaceGroup: vi.fn(), createGroup: vi.fn() },
}));
vi.mock('./recurrence.service', () => ({ recurrenceService: { saveForGroup: vi.fn() } }));

import { integrationRepository } from '../integrations/integration.repository';
import { postRepository } from './post.repository';
import { postService } from './post.service';

describe('editing a draft', () => {
  it('keeps its media brief and its place in internal review', async () => {
    const integration = {
      id: 'ig',
      name: 'Insta',
      picture: null,
      providerIdentifier: 'instagram',
      customerId: 'client-a',
    };
    vi.mocked(postRepository.findGroup).mockResolvedValue([
      {
        id: 'post-1',
        integrationId: 'ig',
        parentPostId: null,
        state: 'DRAFT',
        approvalStep: 'INTERNAL',
        publishDate: new Date('2027-01-05T05:30:00Z'),
        content: 'Hello',
        description: 'A cup of tea',
        firstComment: null,
        media: [],
        delay: 0,
        tags: [],
        creationMethod: 'WEB',
        integration,
      },
    ] as never);
    vi.mocked(integrationRepository.findManyByIds).mockResolvedValue([integration] as never);

    await postService.update({ organizationId: 'org-a', customerIds: ['client-a'] }, 'group-1', {
      type: 'draft',
      date: '2027-01-05T05:30:00Z',
      tagIds: [],
      posts: [{ integrationId: 'ig', values: [{ content: 'New text', mediaIds: [], delay: 0 }] }],
    });

    expect(postRepository.replaceGroup).toHaveBeenCalledWith(
      expect.objectContaining({
        state: 'DRAFT',
        approvalStep: 'INTERNAL',
        description: 'A cup of tea',
      })
    );
  });
});

describe('creating a post', () => {
  it.each(['draft', 'schedule'] as const)(
    'refuses a %s on a channel outside the scope',
    async (type) => {
      vi.mocked(integrationRepository.findManyByIds).mockResolvedValue([
        { id: 'fb', name: 'Page', providerIdentifier: 'facebook', customerId: 'client-b' },
      ] as never);
      await expect(
        postService.create({ organizationId: 'org-a', customerIds: ['client-a'] }, {
          type,
          date: '2030-01-05T05:30:00Z',
          tagIds: [],
          posts: [{ integrationId: 'fb', values: [{ content: 'Hello', mediaIds: [], delay: 0 }] }],
        })
      ).rejects.toMatchObject({ status: 404 });
      expect(postRepository.createGroup).not.toHaveBeenCalled();
    }
  );
});

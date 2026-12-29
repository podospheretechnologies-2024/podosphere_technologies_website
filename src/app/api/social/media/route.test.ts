import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/client-scope', () => ({
  customerIdAllowed: (scope: { customerIds: 'all' | string[] }, id: string) =>
    scope.customerIds === 'all' || scope.customerIds.includes(id),
  singleAssignedCustomerId: (scope: { customerIds: 'all' | string[] }) =>
    scope.customerIds === 'all' ? null : scope.customerIds[0],
  getClientScope: vi.fn(),
}));
vi.mock('@/modules/social/server/posts/post-access', () => ({ DRAFT_WORK: ['draft', 'publish'] }));
vi.mock('@/modules/social/server/media/media-vision.service', () => ({}));
vi.mock('@/modules/social/server/media/platform-resize', () => ({}));
vi.mock('@/modules/social/server/storage/storage.factory', () => ({
  getStorage: () => ({ save: async () => ({ key: 'k', url: '/k.mp4' }) }),
}));
vi.mock('@/modules/social/server/media/media.repository', () => ({
  mediaRepository: {
    findEvenDeleted: vi.fn(),
    create: vi.fn(async (data: object) => ({ id: 'new', createdAt: new Date(), ...data })),
  },
}));

import { mediaRepository } from '@/modules/social/server/media/media.repository';
import { getClientScope } from '@/shared/server/client-scope';
import { POST } from './route';

const MP4 = new Uint8Array([0, 0, 0, 24, ...Buffer.from('ftypisom0000isommp42')]);

function upload(headers: Record<string, string> = {}) {
  return POST(
    new NextRequest('https://social.example.com/api/social/media', {
      method: 'POST',
      headers: { 'x-file-name': 'a.mp4', 'x-media-format': 'reel', ...headers },
      body: MP4,
    })
  );
}
const stored = (row: object | null) =>
  vi.mocked(mediaRepository.findEvenDeleted).mockResolvedValue(row as never);
const created = () => vi.mocked(mediaRepository.create).mock.calls[0][0];

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getClientScope).mockImplementation(
    async (_need, client) =>
      ({ organizationId: 'org', customerIds: client ? [client] : 'all' }) as never
  );
});

describe('uploading an edited video', () => {
  it('takes over the client, the AI mark and the alt text', async () => {
    stored({ customerId: 'client-a', aiGenerated: true, alt: 'A lamp' });
    expect((await upload({ 'x-source-media-id': 'm1' })).status).toBe(201);
    expect(getClientScope).toHaveBeenLastCalledWith(['draft', 'publish'], 'client-a');
    expect(created()).toMatchObject({ customerId: 'client-a', aiGenerated: true, alt: 'A lamp' });
  });

  it('is refused for a video of a client that this person does not work for', async () => {
    vi.mocked(getClientScope).mockResolvedValue({
      organizationId: 'org',
      customerIds: ['client-b'],
    });
    stored({ customerId: 'client-a', aiGenerated: false, alt: null });
    expect((await upload({ 'x-source-media-id': 'm1' })).status).toBe(404);
    stored(null);
    expect((await upload({ 'x-source-media-id': 'm1' })).status).toBe(404);
    expect(mediaRepository.create).not.toHaveBeenCalled();
  });

  it('changes nothing for other uploads', async () => {
    expect((await upload()).status).toBe(201);
    expect(mediaRepository.findEvenDeleted).not.toHaveBeenCalled();
    expect(created()).toMatchObject({ customerId: null, aiGenerated: false, alt: null });
  });
});

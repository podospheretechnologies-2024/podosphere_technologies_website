import { beforeEach, expect, it, vi } from 'vitest';

const later = vi.hoisted(() => [] as (() => Promise<void>)[]);
vi.mock('server-only', () => ({}));
vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  after: (run: () => Promise<void>) => later.push(run),
}));
vi.mock('@/modules/social/server/bio-pages/bio-public.service', () => ({
  bioPublicService: { resolveItem: vi.fn(), recordItemClick: vi.fn() },
}));

import { bioPublicService } from '@/modules/social/server/bio-pages/bio-public.service';
import { GET } from './route';

const tap = (id: string) =>
  GET(new Request(`https://s.example/bi/${id}`), { params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.clearAllMocks();
  later.length = 0;
});

it('sends the visitor on, then counts the tap', async () => {
  vi.mocked(bioPublicService.resolveItem).mockResolvedValue('https://shop.example/vase');
  const response = await tap('i1');
  expect(response.status).toBe(302);
  expect(response.headers.get('location')).toBe('https://shop.example/vase');
  expect(bioPublicService.recordItemClick).not.toHaveBeenCalled();
  vi.mocked(bioPublicService.recordItemClick).mockRejectedValue(new Error('database is busy'));
  await expect(later[0]()).resolves.toBeUndefined();
  expect(bioPublicService.recordItemClick).toHaveBeenCalledWith('i1');
});

it('answers 404 and counts nothing without a target', async () => {
  vi.mocked(bioPublicService.resolveItem).mockResolvedValue(null);
  expect((await tap('gone')).status).toBe(404);
  expect((await tap(' ')).status).toBe(404);
  expect(later).toHaveLength(0);
});

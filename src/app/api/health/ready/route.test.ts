import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/prisma', () => ({ prisma: { $queryRaw: vi.fn().mockResolvedValue([]) } }));
vi.mock('@/shared/lib/redis', () => ({ getRedis: () => ({ ping: async () => 'PONG' }) }));
vi.mock('@/shared/lib/queue', () => ({ createQueueConnection: () => ({}) }));
vi.mock('bullmq', () => ({
  Queue: class {
    getJobCounts = async () => ({ waiting: 1 });
  },
}));

import { GET } from './route';

it('lists every queue the server uses', async () => {
  const root = path.join(process.cwd(), 'src/modules');
  const names = readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.queue.ts') || file.endsWith('.worker.ts'))
    .flatMap((file) => [
      ...readFileSync(path.join(root, file), 'utf8').matchAll(/QUEUE_NAME = '([^']+)'/g),
    ])
    .map((match) => match[1]);

  const response = await GET();
  expect(response.status).toBe(200);
  const { queues } = await response.json();
  expect(names.length).toBeGreaterThan(10);
  expect(Object.keys(queues).sort()).toEqual(names.sort());
});

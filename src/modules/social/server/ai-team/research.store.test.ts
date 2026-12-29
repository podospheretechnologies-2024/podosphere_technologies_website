import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: { socialCustomer: { findFirst: vi.fn() }, socialAiTeamJob: { findFirst: vi.fn() } },
}));

import { prisma } from '@/shared/lib/prisma';
import { loadIdeaLines } from './research.store';

const customer = prisma.socialCustomer.findFirst as unknown as ReturnType<typeof vi.fn>;
const jobs = prisma.socialAiTeamJob.findFirst as unknown as ReturnType<typeof vi.fn>;
const tenant = { organizationId: 'o1', customerId: 'c1' };
const idea = (title: string, kept: boolean) => ({
  id: title,
  title,
  seen: '',
  ourVersion: 'Do it',
  use: 'post',
  format: 'reel',
  sources: [],
  kept,
});

describe('loadIdeaLines', () => {
  const byKind = (outputs: Record<string, object[] | undefined>) =>
    jobs.mockImplementation(async ({ where }: { where: { kind: string } }) =>
      outputs[where.kind] ? { output: { ideas: outputs[where.kind] } } : null
    );
  beforeEach(() => {
    customer.mockResolvedValue({ aiTeamEnabled: true });
  });

  it('gives the ticked ideas of the research and of the report', async () => {
    byKind({ RESEARCH: [idea('One', true), idea('Two', false)], REPORT: [idea('Three', true)] });
    expect(await loadIdeaLines(tenant)).toEqual(['One: Do it (reel)', 'Three: Do it (reel)']);
    for (const [query] of jobs.mock.calls) expect(query.where).toMatchObject(tenant);
  });

  it('stays the same without a report, and gives nothing where the team is off', async () => {
    byKind({ RESEARCH: [idea('One', true)] });
    expect(await loadIdeaLines(tenant)).toEqual(['One: Do it (reel)']);
    customer.mockResolvedValue({ aiTeamEnabled: false });
    expect(await loadIdeaLines(tenant)).toEqual([]);
  });
});

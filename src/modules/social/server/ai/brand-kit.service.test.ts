import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = { id: string; organizationId: string; customerId: string | null; data: object };
let rows: Row[];
const matches = (row: Row, where: object) =>
  Object.entries(where).every(([key, wanted]) => {
    const value = row[key as keyof Row];
    return wanted?.in ? wanted.in.includes(value) : value === wanted;
  });

vi.mock('server-only', () => ({}));
vi.mock('../customers/onboarding-progress', () => ({ advanceOnboardingStep: vi.fn() }));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialBrandKit: {
      findFirst: async ({ where }: { where: object }) =>
        rows.find((row) => matches(row, where)) ?? null,
      update: async ({ where, data }: { where: { id: string }; data: Partial<Row> }) =>
        Object.assign(rows.find((row) => row.id === where.id)!, data),
      create: async ({ data }: { data: Omit<Row, 'id'> }) =>
        rows.push({ ...data, id: `kit-${rows.length}` }),
    },
  },
}));

import { organizationScope } from '@/shared/server/client-scope';
import { brandKitService } from './brand-kit.service';

const all = organizationScope('org-1');
const client = (id: string) => organizationScope('org-1', id);

describe('brand kit', () => {
  beforeEach(() => {
    rows = [
      { id: 'a', organizationId: 'org-1', customerId: 'client-a', data: { brand_name: 'Client A' } },
      { id: 'x', organizationId: 'org-2', customerId: null, data: { brand_name: 'Other agency' } },
    ];
  });

  it('shows the agency’s own kit under "All clients", never a client’s', async () => {
    expect((await brandKitService.get(all)).brand_name).toBe('');
    await brandKitService.save(all, { ...(await brandKitService.get(all)), brand_name: 'Agency' });
    expect((await brandKitService.get(all)).brand_name).toBe('Agency');
    expect((await brandKitService.get(client('client-a'))).brand_name).toBe('Client A');
  });

  it('is empty for a client without a kit', async () => {
    expect((await brandKitService.get(client('client-b'))).brand_name).toBe('');
  });
});

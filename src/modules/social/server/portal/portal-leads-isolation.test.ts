import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/audit.service', () => ({
  logAudit: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('@/shared/lib/prisma', () => {
  const model = () => ({
    findMany: vi.fn().mockResolvedValue([]),
    findFirst: vi.fn().mockResolvedValue(null),
    groupBy: vi.fn().mockResolvedValue([]),
    update: vi.fn().mockResolvedValue({
      id: 'lead-a',
      source: 'whatsapp',
      name: 'Ada',
      email: null,
      phone: '999',
      stage: 'contacted',
      waId: null,
      createdAt: new Date('2026-11-10T00:00:00Z'),
    }),
  });
  return { prisma: { socialLead: model(), socialLeadForm: model() } };
});

import { prisma } from '@/shared/lib/prisma';
import { logAudit } from '@/shared/server/audit.service';
import { portalLeadsQuerySchema } from './portal-leads.schema';
import { portalLeadsService } from './portal-leads.service';

const ORG = 'org-a';
const CLIENT_A = 'client-a';
const CLIENT_B = 'client-b';

type Mocked = Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const db = prisma as unknown as Mocked;

function whereOf(fn: ReturnType<typeof vi.fn>) {
  return (fn.mock.calls[0]?.[0] as { where: Record<string, unknown> }).where;
}

const sessionA = {
  approverId: 'apr-a',
  organizationId: ORG,
  customerId: CLIENT_A,
  mustChangePassword: false,
};

describe('portal leads tenant isolation', () => {
  beforeEach(() => vi.clearAllMocks());

  it('lists leads only for session org + client', async () => {
    await portalLeadsService.list({ organizationId: ORG, customerId: CLIENT_A });
    expect(whereOf(db.socialLead.findMany)).toEqual({
      organizationId: ORG,
      customerId: CLIENT_A,
    });
  });

  it('does not select payload or CRM fields', async () => {
    await portalLeadsService.list({ organizationId: ORG, customerId: CLIENT_A });
    const select = (
      db.socialLead.findMany.mock.calls[0]?.[0] as { select: Record<string, boolean> }
    ).select;
    expect(select.payload).toBeUndefined();
    expect(select.crmExternalId).toBeUndefined();
    expect(select.assigneeId).toBeUndefined();
    expect(select.score).toBeUndefined();
  });

  it('counts and lists inside the session client only, whatever is searched', async () => {
    await portalLeadsService.list(sessionA, { stage: 'won', search: 'Pooja' });
    for (const query of [db.socialLead.findMany, db.socialLead.groupBy]) {
      expect(whereOf(query)).toMatchObject({ organizationId: ORG, customerId: CLIENT_A });
      expect(JSON.stringify(whereOf(query))).toContain('Pooja');
    }
    expect(whereOf(db.socialLead.findMany).stage).toBe('won');
    // The numbers on the other statuses stay: they are the way to them.
    expect(whereOf(db.socialLead.groupBy).stage).toBeUndefined();
  });

  it('updateStage looks up lead inside session org + client only', async () => {
    db.socialLead.findFirst.mockResolvedValueOnce(null);
    await expect(
      portalLeadsService.updateStage(sessionA, 'lead-of-b', 'qualified')
    ).rejects.toThrow(/Lead not found/);
    expect(whereOf(db.socialLead.findFirst)).toEqual({
      id: 'lead-of-b',
      organizationId: ORG,
      customerId: CLIENT_A,
    });
    expect(db.socialLead.update).not.toHaveBeenCalled();
  });

  it('updateStage refuses to write when lead belongs to another client', async () => {
    const sessionB = { ...sessionA, customerId: CLIENT_B, approverId: 'apr-b' };
    db.socialLead.findFirst.mockResolvedValueOnce(null);
    await expect(portalLeadsService.updateStage(sessionB, 'lead-a', 'won')).rejects.toThrow(
      /Lead not found/
    );
    expect(whereOf(db.socialLead.findFirst)).toEqual({
      id: 'lead-a',
      organizationId: ORG,
      customerId: CLIENT_B,
    });
  });

  it('updateStage writes only after org + client match and audits with approverId', async () => {
    db.socialLead.findFirst.mockResolvedValueOnce({
      id: 'lead-a',
      name: 'Ada',
      email: null,
      phone: '999',
      payload: {},
      stage: 'new',
    });
    const lead = await portalLeadsService.updateStage(sessionA, 'lead-a', 'contacted');
    expect(lead.stage).toBe('contacted');
    expect(db.socialLead.update.mock.calls[0]?.[0]).toMatchObject({
      where: { id: 'lead-a' },
      data: { stage: 'contacted' },
    });
    expect(logAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'portal.lead_stage',
        targetId: 'lead-a',
        metadata: expect.objectContaining({
          customerId: CLIENT_A,
          approverId: 'apr-a',
          to: 'contacted',
        }),
      })
    );
  });
});

describe('portal leads list', () => {
  beforeEach(() => vi.clearAllMocks());

  const lead = (n: number) => ({
    id: `lead-${String(n).padStart(3, '0')}`,
    source: 'whatsapp_ad',
    name: 'Ada',
    email: null,
    phone: '98765 43210',
    waId: null,
    stage: 'new',
    formId: null,
    createdAt: new Date(Date.UTC(2026, 10, 10, 0, 0, 200 - n)),
  });

  it('counts every lead in the database and gives the way to the next page', async () => {
    const rows = Array.from({ length: 51 }, (_, n) => lead(n));
    db.socialLead.findMany.mockResolvedValueOnce(rows);
    db.socialLead.groupBy.mockResolvedValueOnce([
      { stage: 'new', _count: { _all: 109 } },
      { stage: 'won', _count: { _all: 21 } },
    ]);
    const page = await portalLeadsService.list(sessionA);
    expect(page.totals).toEqual({ all: 130, byStage: { new: 109, won: 21 } });
    expect(page.leads).toHaveLength(50);
    expect(page.leads[0]).toMatchObject({ source: 'WhatsApp ad', dial: '919876543210' });
    expect(page.leads[0]).not.toHaveProperty('score');

    const { after } = portalLeadsQuerySchema.parse({ after: page.next });
    db.socialLead.findMany.mockResolvedValueOnce([lead(50)]);
    const last = await portalLeadsService.list(sessionA, { after });
    const { createdAt, id } = rows[49];
    expect(db.socialLead.findMany.mock.lastCall![0].where.OR).toEqual([
      { createdAt: { lt: createdAt } },
      { createdAt, id: { lt: id } },
    ]);
    expect(last.next).toBeNull();
  });

  it('finds a phone number however it was typed', async () => {
    for (const search of ['+91 98765 43210', '098765-43210']) {
      db.socialLead.findMany.mockClear();
      await portalLeadsService.list(sessionA, { search });
      const text = JSON.stringify(whereOf(db.socialLead.findMany));
      expect(text).toMatch(/"waId":\{"contains":"(91)?9876543210"\}/);
    }
  });

  it('refuses a page or a status that cannot exist', () => {
    for (const query of [{ after: 'x' }, { after: '2026-99-99T00:00:00Z_a' }, { stage: 'x' }]) {
      expect(portalLeadsQuerySchema.safeParse(query).success).toBe(false);
    }
  });
});

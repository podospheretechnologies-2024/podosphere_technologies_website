import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = {
  id: string;
  organizationId: string;
  customerId: string | null;
  title: string;
  narrative: string | null;
  periodStart: Date;
  periodEnd: Date;
  pdfUrl: string | null;
  sentAt: Date | null;
  sentById: string | null;
  sentTo: unknown;
  customer: { name: string; deletedAt: Date | null } | null;
};

const mocks = vi.hoisted(() => ({
  sendEmail: vi.fn(),
  assertFeature: vi.fn(),
  monthlyReportTarget: vi.fn(),
  sendMonthlyReport: vi.fn(),
  brandKit: vi.fn(),
  db: {
    socialClientReport: { findFirst: vi.fn(), updateMany: vi.fn(), create: vi.fn() },
    clientApprover: { findMany: vi.fn() },
    socialCustomer: { findFirst: vi.fn() },
    organization: { findUnique: vi.fn() },
    socialIntegration: { findMany: vi.fn() },
    adAccount: { findMany: vi.fn() },
    adInsightDaily: { groupBy: vi.fn() },
    socialSyncState: { findMany: vi.fn() },
    socialPost: { findMany: vi.fn() },
    socialLead: { count: vi.fn() },
    socialInboxThread: { count: vi.fn() },
  },
}));

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/prisma', () => ({ prisma: mocks.db }));
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({ APP_URL: 'https://social.example.com' }),
}));
vi.mock('@/shared/server/mailer', () => ({ sendEmail: mocks.sendEmail }));
vi.mock('../billing/plan.service', () => ({ planService: { assertFeature: mocks.assertFeature } }));
vi.mock('../ai/ai-settings.service', () => ({
  aiSettingsService: { isTextConfigured: vi.fn().mockResolvedValue(false) },
}));
vi.mock('../ai/claude.client', () => ({ askClaude: vi.fn() }));
vi.mock('../ai/brand-kit.service', () => ({ brandKitService: { get: mocks.brandKit } }));
vi.mock('../storage/storage.factory', () => ({
  getStorage: () => ({ save: vi.fn().mockResolvedValue({ url: '/api/social/media/files/a.pdf' }) }),
}));
vi.mock('./report.queue', () => ({ getReportQueue: vi.fn(), REPORT_JOB: {} }));
vi.mock('./report-pdf.process', () => ({
  renderReportPdf: vi.fn().mockResolvedValue(Buffer.from('pdf')),
}));
vi.mock('../whatsapp/agency-whatsapp.service', () => ({
  agencyWhatsAppService: {
    monthlyReportTarget: mocks.monthlyReportTarget,
    sendMonthlyReport: mocks.sendMonthlyReport,
  },
}));

import { Prisma } from '@/generated/prisma/client';
import type { ClientScope } from '@/shared/server/client-scope';
import { emptyBrandKit } from '../../config/brand-kit';
import { aiSettingsService } from '../ai/ai-settings.service';
import { askClaude } from '../ai/claude.client';
import { reportService } from './report.service';

const { db, sendEmail } = mocks;
const scope: ClientScope = { organizationId: 'org-a', customerIds: 'all' };
let row: Row;

/** Does the in-memory report match this `where`? Enough of Prisma for the filters used here. */
function matches(where: Record<string, unknown>): boolean {
  return Object.entries(where).every(([key, wanted]) => {
    const value = row[key as keyof Row];
    if (wanted instanceof Date) return value instanceof Date && +value === +wanted;
    if (wanted && typeof wanted === 'object' && 'in' in wanted) {
      return (wanted.in as unknown[]).includes(value);
    }
    return value === wanted;
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  row = {
    id: 'report-1',
    organizationId: 'org-a',
    customerId: 'client-a',
    title: 'Monthly report',
    narrative: null,
    periodStart: new Date('2027-01-01T00:00:00.000Z'),
    periodEnd: new Date('2027-01-31T23:59:59.999Z'),
    pdfUrl: '/api/social/media/files/a.pdf',
    sentAt: null,
    sentById: null,
    sentTo: null,
    customer: { name: 'Client A', deletedAt: null },
  };
  db.socialClientReport.findFirst.mockImplementation(async ({ where }) =>
    matches(where) ? { ...row } : null
  );
  db.socialClientReport.updateMany.mockImplementation(async ({ where, data }) => {
    if (!matches(where)) return { count: 0 };
    Object.assign(row, data);
    return { count: 1 };
  });
  db.clientApprover.findMany.mockResolvedValue([
    { email: 'one@client.example' },
    { email: 'two@client.example ' },
  ]);
  db.organization.findUnique.mockResolvedValue({ name: 'Agency', slug: 'agency' });
  mocks.brandKit.mockResolvedValue(emptyBrandKit());
  sendEmail.mockResolvedValue({ ok: true, id: 'mail-1' });
  mocks.monthlyReportTarget.mockResolvedValue(null);
});

describe('making a report', () => {
  it('sends nothing, even for an old queued job that still asks for delivery', async () => {
    db.socialCustomer.findFirst.mockResolvedValue({ id: 'client-a', name: 'Client A' });
    db.organization.findUnique.mockResolvedValue({ name: 'Agency' });
    db.socialIntegration.findMany.mockResolvedValue([]);
    db.adAccount.findMany.mockResolvedValue([]);
    db.socialPost.findMany.mockResolvedValue([]);
    db.socialLead.count.mockResolvedValue(0);
    db.socialInboxThread.count.mockResolvedValue(0);
    db.socialClientReport.create.mockImplementation(async ({ data }) => ({ id: 'new', ...data }));
    const { renderReportPdf } = await import('./report-pdf.process');
    vi.mocked(renderReportPdf).mockResolvedValue(Buffer.from('pdf'));

    const staleJob = { organizationId: 'org-a', customerId: 'client-a', deliverEmail: true };
    await reportService.generateMonthlyPdf(staleJob);

    expect(db.socialClientReport.create).toHaveBeenCalledTimes(1);
    expect(db.socialClientReport.create.mock.calls[0][0].data).not.toHaveProperty('sentAt');
    expect(sendEmail).not.toHaveBeenCalled();
    expect(mocks.sendMonthlyReport).not.toHaveBeenCalled();
  });
});

describe('what a report tells about the ads', () => {
  async function make(portalTabs: unknown) {
    db.socialCustomer.findFirst.mockResolvedValue({
      id: 'client-a',
      name: 'Client A',
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      portalTabs,
    });
    db.socialIntegration.findMany.mockResolvedValue([]);
    db.adAccount.findMany.mockResolvedValue([
      { id: 'ad-1', currency: 'INR', status: 1, timezoneName: 'Asia/Kolkata' },
    ]);
    // Read in full up to now, so the month before is compared too.
    db.socialSyncState.findMany.mockResolvedValue([
      { adAccountId: 'ad-1', lastSuccessAt: new Date(), backfillDoneAt: new Date('2026-01-01') },
    ]);
    db.adInsightDaily.groupBy.mockResolvedValue([
      { adAccountId: 'ad-1', _sum: { spend: 55740, clicks: 12, impressions: 340, leads: 9 } },
    ]);
    // `distinct` on the group: one row per post, however many channels it went to.
    db.socialPost.findMany.mockImplementation(async ({ distinct }) =>
      Array(distinct?.[0] === 'group' ? 2 : 4).fill({ group: 'g' })
    );
    db.socialLead.count.mockResolvedValue(3);
    db.socialInboxThread.count.mockResolvedValue(1);
    db.socialClientReport.create.mockImplementation(async ({ data }) => ({ id: 'new', ...data }));
    vi.mocked(aiSettingsService.isTextConfigured).mockResolvedValue(true);
    vi.mocked(askClaude).mockRejectedValue(new Error('no key'));
    const { renderReportPdf } = await import('./report-pdf.process');
    vi.mocked(renderReportPdf).mockResolvedValue(Buffer.from('pdf'));
    await reportService.generateMonthlyPdf({ organizationId: 'org-a', customerId: 'client-a' });
    return {
      metrics: vi.mocked(renderReportPdf).mock.calls[0][0].metrics,
      body: db.socialClientReport.create.mock.calls[0][0].data.body as string,
      facts: vi
        .mocked(askClaude)
        .mock.calls.map(([call]) => call.input)
        .join(),
    };
  }

  it('names the spend, and counts a post on two channels once', async () => {
    const { metrics, body, facts } = await make(null);
    expect(metrics).toMatchObject({
      publishedPosts: 2,
      adSpend: [{ currency: 'INR', amount: 55740 }],
    });
    expect(body).toContain('Ad spend: Rs 55,740');
    expect(facts).toMatch(/The month before .*ad spend Rs 55,740/);
  });

  it('says nothing about it when the agency hides ad spend from this client', async () => {
    const { metrics, body, facts } = await make({ adSpendVisible: false });
    expect(metrics).toMatchObject({ adSpend: null, adClicks: 12, adLeads: 9 });
    expect(body + facts).not.toMatch(/spend|55,?740/i);
    expect(facts).toContain('Ad clicks: 12');
    expect(facts).toMatch(/The month before .*ad clicks 12/);
  });
});

describe('sending a report', () => {
  it('names who it would go to without sending', async () => {
    mocks.monthlyReportTarget.mockResolvedValue({ to: '919999999999' });
    await expect(reportService.recipients(scope, 'report-1')).resolves.toMatchObject({
      clientName: 'Client A',
      emails: ['one@client.example', 'two@client.example'],
      whatsapp: '919999999999',
    });
    expect(sendEmail).not.toHaveBeenCalled();
    expect(row.sentAt).toBeNull();
  });

  it('emails the enabled approvers of that client once and records it', async () => {
    const result = await reportService.send(scope, 'report-1', 'user-1');
    expect(db.clientApprover.findMany.mock.calls[0][0].where).toEqual({
      organizationId: 'org-a',
      customerId: 'client-a',
      disabledAt: null,
    });
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const emails = ['one@client.example', 'two@client.example'];
    expect(sendEmail.mock.calls[0][0].to).toEqual(emails);
    expect(sendEmail.mock.calls[0][0].html).toContain(
      'https://social.example.com/api/social/media/files/a.pdf'
    );
    expect(result).toMatchObject({ emails, whatsapp: null });
    expect(row).toMatchObject({ sentById: 'user-1', sentTo: emails });
    expect(row.sentAt).toBeInstanceOf(Date);

    await expect(reportService.send(scope, 'report-1', 'user-1')).rejects.toMatchObject({
      status: 409,
    });
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it("uses the logo and colour of that client's own brand kit", async () => {
    mocks.brandKit.mockResolvedValue({
      ...emptyBrandKit(),
      logo_url: 'https://client.example/logo.png',
      primary_colour: '#C2410C',
    });
    await reportService.send(scope, 'report-1', 'user-1');
    expect(mocks.brandKit).toHaveBeenCalledWith({
      organizationId: 'org-a',
      customerIds: ['client-a'],
    });
    const { html } = sendEmail.mock.calls[0][0];
    expect(html).toContain('https://client.example/logo.png');
    expect(html).toContain('#C2410C');
    expect(html).toContain('Sent by Agency');
  });

  it('still goes out, without the logo, when the brand kit cannot be read', async () => {
    mocks.brandKit.mockRejectedValue(new Error('db'));
    await reportService.send(scope, 'report-1', 'user-1');
    const { html } = sendEmail.mock.calls[0][0];
    expect(html).toContain('Client A');
    expect(html).not.toContain('<img');
    expect(row.sentAt).toBeInstanceOf(Date);
  });

  it('a double press sends one email', async () => {
    const results = await Promise.allSettled([
      reportService.send(scope, 'report-1', 'user-1'),
      reportService.send(scope, 'report-1', 'user-1'),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(results.find((result) => result.status === 'rejected')).toMatchObject({
      reason: { status: 409 },
    });
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it.each<[string, ClientScope]>([
    ['another organization', { organizationId: 'org-b', customerIds: 'all' }],
    ['another client', { organizationId: 'org-a', customerIds: ['client-b'] }],
  ])('404 for %s', async (_label, other) => {
    await expect(reportService.send(other, 'report-1', 'user-1')).rejects.toMatchObject({
      status: 404,
    });
    await expect(reportService.recipients(other, 'report-1')).rejects.toMatchObject({
      status: 404,
    });
    expect(sendEmail).not.toHaveBeenCalled();
    expect(row.sentAt).toBeNull();
  });

  it('refuses when the client has no approver address', async () => {
    db.clientApprover.findMany.mockResolvedValue([]);
    await expect(reportService.send(scope, 'report-1', 'user-1')).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining('no approver email'),
    });
    expect(sendEmail).not.toHaveBeenCalled();
    expect(row.sentAt).toBeNull();
  });

  it('refuses a report without a PDF or a client', async () => {
    row.pdfUrl = null;
    await expect(reportService.send(scope, 'report-1', 'u')).rejects.toMatchObject({ status: 400 });
    row.pdfUrl = '/a.pdf';
    row.customerId = null;
    await expect(reportService.send(scope, 'report-1', 'u')).rejects.toMatchObject({ status: 400 });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it.each([
    ['fails', () => sendEmail.mockResolvedValueOnce({ ok: false, error: 'down' })],
    [
      'is not set up',
      () => sendEmail.mockResolvedValueOnce({ ok: false, skipped: true, reason: 'x' }),
    ],
    ['throws', () => sendEmail.mockRejectedValueOnce(new Error('down'))],
  ])('stays ready to send when the email %s', async (_label, breakEmail) => {
    breakEmail();
    mocks.monthlyReportTarget.mockResolvedValue({ to: '919999999999' });
    await expect(reportService.send(scope, 'report-1', 'user-1')).rejects.toMatchObject({
      status: 502,
    });
    expect(row).toMatchObject({ sentAt: null, sentById: null });
    expect(row.sentTo).toBe(Prisma.DbNull);
    expect(mocks.sendMonthlyReport).not.toHaveBeenCalled();

    await expect(reportService.send(scope, 'report-1', 'user-1')).resolves.toBeDefined();
  });

  describe('WhatsApp copy', () => {
    beforeEach(() => {
      mocks.monthlyReportTarget.mockResolvedValue({ to: '919999999999' });
      mocks.sendMonthlyReport.mockResolvedValue('919999999999');
      db.socialLead.count.mockResolvedValue(4);
      db.adAccount.findMany.mockResolvedValue([{ id: 'ad-1', currency: 'INR' }]);
      db.adInsightDaily.groupBy.mockResolvedValue([
        { adAccountId: 'ad-1', _sum: { spend: 1000, leads: 9 } },
      ]);
    });

    it("states the numbers of the report's own month and client", async () => {
      const result = await reportService.send(scope, 'report-1', 'user-1');
      expect(result.whatsapp).toBe('919999999999');
      expect(db.socialLead.count.mock.calls[0][0].where).toEqual({
        organizationId: 'org-a',
        customerId: { in: ['client-a'] },
        // January 2027 from midnight to midnight in India.
        createdAt: {
          gte: new Date('2026-12-31T18:30:00.000Z'),
          lt: new Date('2027-01-31T18:30:00.000Z'),
        },
      });
      expect(mocks.sendMonthlyReport.mock.calls[0][0]).toMatchObject({
        leads: 4,
        spend: [{ currency: 'INR', amount: 1000 }],
        costPerLead: [{ currency: 'INR', amount: 250 }],
      });
    });

    it('leaves out what the ads cost when the agency hides it from this client', async () => {
      db.socialCustomer.findFirst.mockResolvedValue({ portalTabs: { adSpendVisible: false } });
      await reportService.send(scope, 'report-1', 'user-1');
      expect(mocks.sendMonthlyReport.mock.calls[0][0]).toMatchObject({
        leads: 4,
        spend: null,
        costPerLead: [],
      });
    });

    it('is skipped, never sent with made-up numbers, when they cannot be read', async () => {
      db.socialLead.count.mockRejectedValue(new Error('db'));
      const result = await reportService.send(scope, 'report-1', 'user-1');
      expect(result.whatsapp).toBeNull();
      expect(mocks.sendMonthlyReport).not.toHaveBeenCalled();
      expect(row.sentAt).toBeInstanceOf(Date);
    });
  });
});

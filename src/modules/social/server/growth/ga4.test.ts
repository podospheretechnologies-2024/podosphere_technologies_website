import { beforeEach, describe, expect, it, vi } from 'vitest';
import { contactEvents } from '../../lib/ga4-contacts';
import {
  breakdownRequest,
  otherSiteThan,
  parseAccountSummaries,
  parseBreakdownReport,
  parseDailyReport,
  parseDataStreams,
  parseSiteReports,
  parseTotalsReport,
  siteRequests,
} from './ga4.client';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({ APP_URL: 'https://app.test', ENCRYPTION_KEY: 'x'.repeat(32) }),
}));
vi.mock('@/shared/lib/redis', () => ({ redis: { set: vi.fn(), getdel: vi.fn() } }));
vi.mock('@/shared/lib/prisma', () => {
  const model = () => ({
    findFirst: vi.fn().mockResolvedValue(null),
    findUnique: vi.fn().mockResolvedValue(null),
    findMany: vi.fn().mockResolvedValue([]),
    update: vi.fn().mockResolvedValue({}),
    upsert: vi.fn().mockResolvedValue({}),
    deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
  });
  return {
    prisma: {
      socialGa4Connection: model(),
      socialGa4Property: model(),
      ga4DailyMetric: model(),
      ga4TrafficSnapshot: model(),
      socialBlog: model(),
      $transaction: vi.fn().mockResolvedValue([]),
    },
  };
});

describe('GA4 parsers', () => {
  it('lists only ordinary numeric properties with their account name', () => {
    const out = parseAccountSummaries({
      accountSummaries: [
        {
          displayName: 'Siyara',
          propertySummaries: [
            {
              property: 'properties/123',
              displayName: 'Siyara Store',
              propertyType: 'PROPERTY_TYPE_ORDINARY',
            },
            {
              property: 'properties/456',
              displayName: 'Roll-up',
              propertyType: 'PROPERTY_TYPE_ROLLUP',
            },
            { property: 'properties/789' },
          ],
        },
      ],
    });
    expect(out).toEqual([
      { propertyId: '123', displayName: 'Siyara Store', accountName: 'Siyara' },
      { propertyId: '789', displayName: '789', accountName: 'Siyara' },
    ]);
  });

  it('turns YYYYMMDD rows into sorted days and maps GA4 metric names', () => {
    const rows = parseDailyReport({
      dimensionHeaders: [{ name: 'date' }],
      metricHeaders: [
        { name: 'sessions' },
        { name: 'ecommercePurchases' },
        { name: 'purchaseRevenue' },
      ],
      rows: [
        {
          dimensionValues: [{ value: '20261102' }],
          metricValues: [{ value: '20' }, { value: '2' }, { value: '1999.456' }],
        },
        {
          dimensionValues: [{ value: '20261101' }],
          metricValues: [{ value: '10' }, { value: '0' }, { value: '0' }],
        },
        {
          dimensionValues: [{ value: '(other)' }],
          metricValues: [{ value: '5' }, { value: '0' }, { value: '0' }],
        },
      ],
    });
    expect(rows.map((r) => r.date)).toEqual(['2026-11-01', '2026-11-02']);
    expect(rows[1]).toMatchObject({ sessions: 20, purchases: 2, revenue: 1999.46, addToCarts: 0 });
  });

  it('reads totals from a report without dimensions, zero when empty', () => {
    expect(
      parseTotalsReport({
        metricHeaders: [{ name: 'totalUsers' }],
        rows: [{ metricValues: [{ value: '42' }] }],
      }).totalUsers
    ).toBe(42);
    expect(parseTotalsReport({}).sessions).toBe(0);
  });

  it('parses breakdown rows and labels empty dimensions', () => {
    const rows = parseBreakdownReport({
      metricHeaders: [
        { name: 'sessions' },
        { name: 'totalUsers' },
        { name: 'addToCarts' },
        { name: 'ecommercePurchases' },
        { name: 'purchaseRevenue' },
      ],
      rows: [
        {
          dimensionValues: [{ value: '' }],
          metricValues: [
            { value: '9' },
            { value: '7' },
            { value: '3' },
            { value: '1' },
            { value: '500' },
          ],
        },
      ],
    });
    expect(rows).toEqual([
      { name: '(not set)', sessions: 9, users: 7, atc: 3, purchases: 1, revenue: 500 },
    ]);
  });

  it('builds a relative-date breakdown request', () => {
    const req = breakdownRequest('deviceCategory', 30, 5);
    expect(req.dateRanges).toEqual([{ startDate: '29daysAgo', endDate: 'today' }]);
    expect(req.limit).toBe(5);
  });
});

describe('GA4 property assignment isolation', () => {
  beforeEach(() => vi.clearAllMocks());

  it('refuses a property that belongs to another client', async () => {
    const { prisma } = await import('@/shared/lib/prisma');
    const { ga4Service } = await import('./ga4.service');
    const find = prisma.socialGa4Property.findFirst as unknown as ReturnType<typeof vi.fn>;
    find.mockResolvedValueOnce(null); // client A has no property yet
    find.mockResolvedValueOnce({
      id: 'row-1',
      organizationId: 'org',
      propertyId: '123',
      customerId: 'client-B',
    });
    await expect(ga4Service.assign('org', 'client-A', '123')).rejects.toMatchObject({
      status: 409,
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('drops synced rows when a property moves to a client', async () => {
    const { prisma } = await import('@/shared/lib/prisma');
    const { ga4Service } = await import('./ga4.service');
    const find = prisma.socialGa4Property.findFirst as unknown as ReturnType<typeof vi.fn>;
    find.mockResolvedValueOnce(null);
    find.mockResolvedValueOnce({
      id: 'row-1',
      organizationId: 'org',
      propertyId: '123',
      customerId: null,
    });
    await expect(ga4Service.assign('org', 'client-A', '123')).resolves.toBe('row-1');
    expect(prisma.ga4DailyMetric.deleteMany).toHaveBeenCalledWith({
      where: { organizationId: 'org', propertyId: '123' },
    });
    expect(prisma.ga4TrafficSnapshot.deleteMany).toHaveBeenCalledWith({
      where: { organizationId: 'org', propertyId: '123' },
    });
  });
});

describe('GA4 website details', () => {
  /** One row per dimension text ("Jaipur|India" is two dimensions): [metric, users]. */
  const report = (metric: string, rows: Record<string, [number, number]>) => ({
    metricHeaders: [{ name: metric }, { name: 'totalUsers' }],
    rows: Object.entries(rows).map(([dims, values]) => ({
      dimensionValues: dims.split('|').map((value) => ({ value })),
      metricValues: values.map((value) => ({ value: String(value) })),
    })),
  });

  it('asks for pages, cities and events in one batch and reads them in that order', () => {
    const requests = siteRequests(30);
    expect(requests.map((r) => r.dimensions?.map((d) => d.name))).toEqual([
      ['pagePath'],
      ['city', 'country'],
      ['eventName'],
    ]);
    expect(requests.length).toBeLessThanOrEqual(5);
    expect(requests[0].dateRanges).toEqual([{ startDate: '29daysAgo', endDate: 'today' }]);
    expect(
      parseSiteReports([
        report('screenPageViews', { '/contact': [90, 40] }),
        report('sessions', { 'Jaipur|India': [30, 20], '(not set)|(not set)': [2, 2] }),
        report('eventCount', { generate_lead: [6, 5] }),
      ])
    ).toEqual({
      pages: [{ path: '/contact', views: 90, users: 40 }],
      cities: [
        { name: 'Jaipur, India', sessions: 30, users: 20 },
        { name: 'Unknown', sessions: 2, users: 2 },
      ],
      events: [{ name: 'generate_lead', count: 6, users: 5 }],
    });
  });

  it('finds form leads, WhatsApp clicks and phone clicks by event name', () => {
    const events = [
      ['generate_lead', 6],
      ['whatsapp_click', 4],
      ['WhatsAppClick', 1],
      ['phone_click', 3],
      ['PhoneClick', 2],
      ['click_to_call', 1],
      ['whatsapp_widget_view', 50],
      ['page_view', 900],
    ].map(([name, count]) => ({ name: String(name), count: Number(count) }));
    expect(contactEvents(events)).toEqual({ formLeads: 6, whatsappClicks: 5, phoneClicks: 6 });
    const other = [
      'call_to_action',
      'CallToAction',
      'call_to_action_click',
      'schedule_call',
      'book_a_call',
      'request_call_back',
    ];
    expect(contactEvents(other.map((name) => ({ name, count: 9 }))).phoneClicks).toBe(0);
    const phone = ['call_to_action_phone', 'phone_click_booking_page', 'call_now', 'tel_click'];
    expect(contactEvents(phone.map((name) => ({ name, count: 1 }))).phoneClicks).toBe(4);
    expect(contactEvents([])).toEqual({ formLeads: 0, whatsappClicks: 0, phoneClicks: 0 });
  });

  it('reads the web streams and compares only their address', () => {
    const streams = parseDataStreams({
      dataStreams: [
        {
          type: 'WEB_DATA_STREAM',
          webStreamData: { measurementId: 'G-ABC', defaultUri: 'https://www.shop.example' },
        },
        { type: 'ANDROID_APP_DATA_STREAM' },
      ],
    });
    expect(streams).toEqual([{ url: 'https://www.shop.example', measurementId: 'G-ABC' }]);
    expect(otherSiteThan(streams, 'https://shop.example/collections')).toBeNull();
    expect(otherSiteThan(streams, 'blog.shop.example')).toBeNull();
    expect(otherSiteThan(streams, 'https://other.example')).toBe('other.example');
    expect(otherSiteThan(streams, null)).toBeNull();
    expect(
      otherSiteThan([{ url: null, measurementId: 'G-ABC' }], 'https://other.example')
    ).toBeNull();
  });
});

describe('GA4 website by dates', () => {
  beforeEach(() => vi.clearAllMocks());

  it('adds up the saved days, fills quiet days with 0 and leaves unknown days empty', async () => {
    const { prisma } = await import('@/shared/lib/prisma');
    const { ga4Service } = await import('./ga4.service');
    const mocked = (fn: unknown) => fn as ReturnType<typeof vi.fn>;
    const row = (date: string, sessions: number) => ({
      date: new Date(`${date}T00:00:00Z`),
      sessions,
      totalUsers: sessions - 1,
      newUsers: 1,
      engagedSessions: 2,
      addToCarts: 0,
      checkouts: 0,
      purchases: 0,
      revenue: '0',
      keyEvents: '1.5',
    });
    mocked(prisma.socialGa4Property.findFirst).mockResolvedValueOnce({
      propertyId: '123',
      timeZone: 'Asia/Kolkata',
      lastSyncedAt: new Date('2026-12-25T06:00:00Z'),
    });
    mocked(prisma.ga4DailyMetric.findMany).mockResolvedValueOnce([
      row('2026-12-23', 10),
      row('2026-12-25', 5),
    ]);
    mocked(prisma.ga4DailyMetric.findFirst).mockResolvedValueOnce({
      date: new Date('2026-12-23T00:00:00Z'),
    });

    const result = await ga4Service.websiteDays('org', 'client', {
      from: '2026-12-22',
      to: '2026-12-26',
    });
    expect(mocked(prisma.ga4DailyMetric.findMany).mock.calls[0][0].where).toEqual({
      organizationId: 'org',
      customerId: 'client',
      propertyId: '123',
      date: { gte: new Date('2026-12-22T00:00:00Z'), lte: new Date('2026-12-26T00:00:00Z') },
    });
    expect(result?.savedFrom).toBe('2026-12-23');
    expect(result?.totals).toMatchObject({ sessions: 15, totalUsers: 13, keyEvents: 3 });
    expect(result?.days.map((d) => d.sessions)).toEqual([null, 10, 0, 5, null]);
  });
});

describe('GA4 sync', () => {
  beforeEach(() => vi.clearAllMocks());

  it('saves the numbers also when Google refuses the extra reports', async () => {
    const { prisma } = await import('@/shared/lib/prisma');
    const { ga4Service } = await import('./ga4.service');
    const { encrypt } = await import('@/shared/lib/crypto');
    const { Prisma } = await import('@/generated/prisma/client');
    const mocked = (fn: unknown) => fn as ReturnType<typeof vi.fn>;
    const property = {
      id: 'row',
      organizationId: 'org',
      customerId: 'client',
      propertyId: '123',
      displayName: 'Site',
    };
    mocked(prisma.socialGa4Property.findUnique).mockResolvedValue(property);
    mocked(prisma.socialGa4Connection.findUnique).mockResolvedValue({
      id: 'c',
      accessToken: encrypt('token'),
      tokenExpiration: null,
    });
    const totals = {
      metricHeaders: [{ name: 'sessions' }],
      rows: [{ metricValues: [{ value: '7' }] }],
    };
    let refuse = true;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const body = String(init?.body ?? '');
      const extra = url.includes('dataStreams') || body.includes('eventName');
      if (extra && refuse)
        return Response.json({ error: { message: 'No access' } }, { status: 403 });
      if (url.includes('dataStreams')) {
        return Response.json({
          dataStreams: [
            {
              type: 'WEB_DATA_STREAM',
              webStreamData: { measurementId: 'G-1', defaultUri: 'https://site.example' },
            },
          ],
        });
      }
      return Response.json(
        url.includes('batchRunReports') ? { reports: [totals, {}, {}, {}, {}] } : {}
      );
    });
    vi.stubGlobal('fetch', fetchMock);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await ga4Service.syncProperty('row');
    const first = mocked(prisma.ga4TrafficSnapshot.upsert).mock.calls[0][0].update;
    expect(first.totals.sessions).toBe(7);
    expect(first).toMatchObject({
      pages: Prisma.DbNull,
      cities: Prisma.DbNull,
      events: Prisma.DbNull,
    });
    expect(first).not.toHaveProperty('streams');
    expect(mocked(prisma.socialGa4Property.update).mock.calls[0][0].data.status).toBe('active');

    refuse = false;
    await ga4Service.syncProperty('row');
    const second = mocked(prisma.ga4TrafficSnapshot.upsert).mock.calls[1][0].update;
    expect(second.streams).toEqual([{ url: 'https://site.example', measurementId: 'G-1' }]);
    expect(Array.isArray(second.pages)).toBe(true);

    warn.mockRestore();
    vi.unstubAllGlobals();
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/crypto', () => ({ decrypt: () => 'secret', encrypt: (v: string) => v }));
vi.mock('@/shared/lib/podo-signature', () => ({ buildSignature: () => 'signature' }));
vi.mock('../whatsapp/whatsapp-chat.repository', () => ({ whatsappChatRepository: {} }));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialPodoCrmWhatsAppSync: { findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn() },
    socialLead: { findMany: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    socialCustomer: { findFirst: vi.fn() },
  },
}));

import { prisma } from '@/shared/lib/prisma';
import { podoCrmLeadSyncService } from './podocrm-lead-sync.service';
import { podoCrmWhatsAppSyncService } from './podocrm-whatsapp-sync.service';

const db = prisma as unknown as Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const LINKED = new Date('2026-10-05T11:25:00Z');
const CHOSEN = new Date('2026-12-27T09:00:00Z');
const link = (leadScope: string | null, leadScopeSetAt: Date | null = CHOSEN) => ({
  organizationId: 'org-a',
  podocrmBaseUrl: 'https://crm.test/api',
  podocrmCompanyId: '8',
  phoneNumberId: '1',
  syncSecret: 'x',
  linkedAt: LINKED,
  lastPingAt: null,
  createdAt: LINKED,
  leadScope,
  leadScopeSetAt,
});
const lead = (customerId: string | null) => ({
  id: 'lead-1',
  source: 'facebook',
  externalId: 'ext-1',
  name: 'Asha',
  email: null,
  phone: '+919800000000',
  stage: 'new',
  score: 1,
  scoreReasons: [],
  customerId,
  payload: {},
  createdAt: new Date(),
});
const stored = (customerId: string | null, createdAt = new Date(CHOSEN.getTime() + 1000)) => ({
  customerId,
  createdAt,
  crmSyncedAt: null,
  catchUpAt: null as Date | null,
});
const fetchMock = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'info').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  fetchMock.mockResolvedValue(Response.json({ success: true, data: { lead_id: 'crm-1' } }));
});

describe('whose leads PodoCRM gets', () => {
  it.each([
    [null, 'c1', false],
    ['c1', 'c1', true],
    ['c1', 'c2', false],
    ['c1', null, false],
    ['all', 'c2', true],
    ['all', null, true],
  ])('choice %s, lead of client %s: %s', async (scope, customerId, goes) => {
    db.socialPodoCrmWhatsAppSync.findUnique.mockResolvedValue(link(scope));
    expect(await podoCrmLeadSyncService.mayAutoPush('org-a', stored(customerId))).toBe(goes);
    const push = podoCrmLeadSyncService.pushLead({
      organizationId: 'org-a',
      lead: lead(customerId),
    });
    if (goes) await expect(push).resolves.toMatchObject({ ok: true });
    else await expect(push).rejects.toMatchObject({ status: 409 });
    expect(fetchMock).toHaveBeenCalledTimes(goes ? 1 : 0);
  });

  it('is nobody when PodoCRM is not linked', async () => {
    db.socialPodoCrmWhatsAppSync.findUnique.mockResolvedValue(null);
    expect(await podoCrmLeadSyncService.mayAutoPush('org-a', stored('c1'))).toBe(false);
  });

  it('leaves leads from before the choice to the Send to CRM button', async () => {
    db.socialPodoCrmWhatsAppSync.findUnique.mockResolvedValue(link('c1'));
    const old = stored('c1', new Date(CHOSEN.getTime() - 1000));
    expect(await podoCrmLeadSyncService.mayAutoPush('org-a', old)).toBe(false);
    const recovered = { ...stored('c1'), catchUpAt: CHOSEN };
    expect(await podoCrmLeadSyncService.mayAutoPush('org-a', recovered)).toBe(false);
    // One that someone sent by hand keeps getting its stage changes.
    const sent = { ...old, crmSyncedAt: CHOSEN };
    expect(await podoCrmLeadSyncService.mayAutoPush('org-a', sent)).toBe(true);
    // One sent before this pairing may have gone to another company.
    const sentElsewhere = { ...old, crmSyncedAt: new Date(LINKED.getTime() - 1000) };
    expect(await podoCrmLeadSyncService.mayAutoPush('org-a', sentElsewhere)).toBe(false);
    await expect(
      podoCrmLeadSyncService.pushLead({ organizationId: 'org-a', lead: lead('c1') })
    ).resolves.toMatchObject({ ok: true });
  });
});

describe('the retry of failed pushes', () => {
  it('leaves out a lead that is being sent, and gives one back that fails', async () => {
    db.socialPodoCrmWhatsAppSync.findMany.mockResolvedValue([link('all')]);
    db.socialPodoCrmWhatsAppSync.findUnique.mockResolvedValue(link('all'));
    db.socialLead.findMany.mockResolvedValue([{ ...lead('c1'), organizationId: 'org-a' }]);
    db.socialLead.updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await podoCrmLeadSyncService.retryFailedPushes()).toEqual({ pushed: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(db.socialLead.updateMany.mock.calls[0]![0].where).toMatchObject({
      crmSyncedAt: null,
      catchUpAt: null,
      OR: [{ crmPushingAt: null }, { crmPushingAt: { lt: expect.any(Date) } }],
    });

    db.socialLead.updateMany.mockResolvedValue({ count: 1 });
    fetchMock.mockResolvedValueOnce(Response.json({ success: false }, { status: 500 }));
    expect(await podoCrmLeadSyncService.retryFailedPushes()).toEqual({ pushed: 0 });
    expect(db.socialLead.updateMany.mock.calls.at(-1)![0].data).toEqual({ crmPushingAt: null });
    expect(db.socialLead.update).not.toHaveBeenCalled();

    expect(await podoCrmLeadSyncService.retryFailedPushes()).toEqual({ pushed: 1 });
    expect(db.socialLead.update.mock.calls[0]![0].data).toEqual({
      crmSyncedAt: expect.any(Date),
      crmPushingAt: null,
      crmExternalId: 'crm-1',
    });
  });

  it('asks for nothing while nobody has chosen', async () => {
    db.socialPodoCrmWhatsAppSync.findMany.mockResolvedValue([link(null, null)]);
    expect(await podoCrmLeadSyncService.retryFailedPushes()).toEqual({ pushed: 0 });
    expect(db.socialLead.findMany).not.toHaveBeenCalled();
  });

  it("asks only for the chosen client's leads that came after the choice", async () => {
    db.socialPodoCrmWhatsAppSync.findMany.mockResolvedValue([
      link('c1'),
      { ...link('all'), organizationId: 'org-b' },
    ]);
    db.socialLead.findMany.mockResolvedValue([]);
    await podoCrmLeadSyncService.retryFailedPushes();
    const { where } = db.socialLead.findMany.mock.calls[0]![0];
    expect(where.crmSyncedAt).toBeNull();
    expect(where.AND[1].OR).toEqual([
      { organizationId: 'org-a', customerId: 'c1', createdAt: { gte: CHOSEN } },
      { organizationId: 'org-b', createdAt: { gte: CHOSEN } },
    ]);
  });
});

describe('choosing whose leads go', () => {
  it("refuses another workspace's client", async () => {
    db.socialPodoCrmWhatsAppSync.findUnique.mockResolvedValue(link(null, null));
    db.socialCustomer.findFirst.mockResolvedValue(null);
    await expect(podoCrmWhatsAppSyncService.setLeadScope('org-a', 'c9')).rejects.toMatchObject({
      status: 404,
    });
    expect(db.socialCustomer.findFirst.mock.calls[0]![0].where).toEqual({
      id: 'c9',
      organizationId: 'org-a',
      deletedAt: null,
    });
    expect(db.socialPodoCrmWhatsAppSync.update).not.toHaveBeenCalled();
  });

  it('saves the choice with its date, and the same choice again changes nothing', async () => {
    db.socialPodoCrmWhatsAppSync.findUnique.mockResolvedValueOnce(link(null, null));
    db.socialCustomer.findFirst.mockResolvedValue({ id: 'c1' });
    db.socialPodoCrmWhatsAppSync.update.mockResolvedValue(link('c1'));
    expect(await podoCrmWhatsAppSyncService.setLeadScope('org-a', 'c1')).toMatchObject({
      leadScope: 'c1',
    });
    expect(db.socialPodoCrmWhatsAppSync.update).toHaveBeenCalledWith({
      where: { organizationId: 'org-a' },
      data: { leadScope: 'c1', leadScopeSetAt: expect.any(Date) },
    });
    db.socialPodoCrmWhatsAppSync.findUnique.mockResolvedValueOnce(link('c1'));
    await podoCrmWhatsAppSyncService.setLeadScope('org-a', 'c1');
    expect(db.socialPodoCrmWhatsAppSync.update).toHaveBeenCalledTimes(1);
  });
});

describe('what PodoCRM says about a lead it got', () => {
  const push = async (data: Record<string, unknown>) => {
    db.socialPodoCrmWhatsAppSync.findUnique.mockResolvedValue(link('all'));
    fetchMock.mockResolvedValue(Response.json({ success: true, data }));
    return podoCrmLeadSyncService.pushLead({ organizationId: 'org-a', lead: lead('c1') });
  };

  it('has nothing to add for a lead that is open there', async () => {
    expect(await push({ lead_id: '31', lead_state: 'live' })).toEqual({
      ok: true,
      crmExternalId: '31',
      crmNote: null,
    });
    expect((await push({ lead_id: '31' })).crmNote).toBeNull();
  });

  it('tells when the lead is in the Recycle Bin or gone there', async () => {
    expect((await push({ lead_id: '31', lead_state: 'recycle_bin' })).crmNote).toMatch(/Recycle Bin/);
    expect((await push({ lead_id: '31', lead_state: 'deleted' })).crmNote).toMatch(/deleted for good/);
  });

  it('passes on why PodoCRM refused a lead', async () => {
    db.socialPodoCrmWhatsAppSync.findUnique.mockResolvedValue(link('all'));
    fetchMock.mockResolvedValue(
      Response.json({ success: false, message: 'No phone number.' }, { status: 422 })
    );
    await expect(
      podoCrmLeadSyncService.pushLead({ organizationId: 'org-a', lead: lead('c1') })
    ).rejects.toMatchObject({ status: 422, message: 'No phone number.' });
  });
});

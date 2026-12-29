import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/audit.service', () => ({ logAudit: vi.fn() }));
vi.mock('./onboarding-progress', () => ({ advanceOnboardingStep: vi.fn() }));
vi.mock('./channel-mapping', () => ({
  CHANNEL_MAPPING_SELECT: { id: true },
  countChannelRows: vi.fn(),
  moveChannelRows: vi.fn(),
}));
const removePrivate = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('../storage/storage.factory', () => ({ getStorage: () => ({ removePrivate }) }));
vi.mock('../creators/creator-removal.service', () => ({
  creatorRemovalService: { forgetClient: vi.fn() },
}));
vi.mock('../billing/plan.service', () => ({
  planService: {
    assertClientCapacity: vi.fn(),
    get: vi.fn().mockResolvedValue({ maxClients: 10, label: 'Starter' }),
  },
}));
vi.mock('@/shared/lib/prisma', () => {
  const model = () => ({
    findMany: vi.fn(),
    findFirst: vi.fn(),
    findFirstOrThrow: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    count: vi.fn().mockResolvedValue(0),
  });
  const prisma: Record<string, unknown> = {
    organization: model(),
    socialCustomer: model(),
    clientApprover: model(),
    socialIntegration: model(),
    adAccount: model(),
    socialGoogleAdsAccount: model(),
    socialReviewCard: { deleteMany: vi.fn() },
    socialResearchSource: { deleteMany: vi.fn() },
    socialReelStudy: { findMany: vi.fn(), deleteMany: vi.fn() },
    socialAiTeamJob: { deleteMany: vi.fn() },
  };
  prisma.$transaction = vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma));
  return { prisma };
});

import { prisma } from '@/shared/lib/prisma';
import { errorResponse, HttpError } from '@/shared/server/http-error';
import { countChannelRows, moveChannelRows } from './channel-mapping';
import { customerService } from './customer.service';

type Mocked = Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const db = prisma as unknown as Mocked;

const ORG = 'org-a';
const PAGE = { id: 'ch-1', name: 'Acme Page', customerId: 'old' };
const META = { externalId: 'act_1', name: 'Acme Ads', customerId: 'old', isAgencyAccount: false };
const GOOGLE = { googleCustomerId: '123', name: 'Acme Google', customerId: 'old' };
const LINKS = { integrationIds: ['ch-1'], adAccountIds: ['act_1'], googleAdAccountIds: ['123'] };

async function refusal(run: Promise<unknown>): Promise<HttpError> {
  const error = await run.then(
    () => null,
    (reason: unknown) => reason
  );
  expect(error).toBeInstanceOf(HttpError);
  return error as HttpError;
}

describe('moving a channel or ad account from another client', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.socialIntegration.findMany.mockImplementation(async ({ where }) =>
      where.id?.in?.includes('ch-1') ? [PAGE] : []
    );
    db.adAccount.findMany.mockResolvedValue([META]);
    db.socialGoogleAdsAccount.findMany.mockResolvedValue([GOOGLE]);
    db.socialCustomer.findFirst.mockResolvedValue({ id: 'new' });
    db.socialCustomer.findMany.mockResolvedValue([{ id: 'old', name: 'Francoleone' }]);
    db.socialCustomer.create.mockResolvedValue({ id: 'created' });
    vi.mocked(countChannelRows).mockResolvedValue({ posts: 4, threads: 0, leads: 1 });
    vi.mocked(moveChannelRows).mockResolvedValue({ posts: 4, threads: 0, leads: 1 });
  });

  it('refuses, naming every move of every kind at once', async () => {
    const error = await refusal(customerService.updateClientLinks(ORG, 'new', LINKS));
    expect(error.status).toBe(409);
    expect(error.details).toEqual({
      moves: [
        {
          kind: 'channel',
          id: 'ch-1',
          name: 'Acme Page',
          agency: false,
          fromClient: 'Francoleone',
          follows: { posts: 4, threads: 0, leads: 1 },
        },
        { kind: 'meta_ad', id: 'act_1', name: 'Acme Ads', agency: false, fromClient: 'Francoleone' },
        { kind: 'google_ad', id: '123', name: 'Acme Google', agency: false, fromClient: 'Francoleone' },
      ],
    });
    expect(db.socialIntegration.update).not.toHaveBeenCalled();
    expect(db.adAccount.updateMany).not.toHaveBeenCalled();
    expect(db.socialGoogleAdsAccount.updateMany).not.toHaveBeenCalled();
  });

  it('puts the moves in the response body next to the message', async () => {
    const error = await refusal(customerService.updateClientLinks(ORG, 'new', LINKS));
    const body = await errorResponse(error).json();
    expect(body.error).toContain('Acme Page (on Francoleone)');
    expect(body.moves).toHaveLength(3);
  });

  it('looks up owners and assets only inside the workspace', async () => {
    await refusal(customerService.updateClientLinks(ORG, 'new', LINKS));
    for (const model of ['socialIntegration', 'adAccount', 'socialGoogleAdsAccount', 'socialCustomer']) {
      for (const [args] of db[model].findMany.mock.calls) {
        expect(args.where.organizationId).toBe(ORG);
      }
    }
  });

  it('moves them once the move is confirmed', async () => {
    await customerService.updateClientLinks(ORG, 'new', { ...LINKS, force: true });
    expect(db.socialIntegration.update).toHaveBeenCalledWith({
      where: { id: 'ch-1' },
      data: { customerId: 'new' },
    });
    expect(vi.mocked(moveChannelRows).mock.calls[0]?.slice(3)).toEqual(['old', 'new']);
    expect(db.adAccount.updateMany).toHaveBeenLastCalledWith({
      where: { organizationId: ORG, externalId: { in: ['act_1'] } },
      data: { customerId: 'new' },
    });
  });

  it('never takes anything of another workspace, not even when confirmed', async () => {
    // What a lookup inside this workspace finds of another workspace's ids: nothing.
    for (const model of ['socialIntegration', 'adAccount', 'socialGoogleAdsAccount']) {
      db[model].findMany.mockResolvedValue([]);
    }
    const groups = [{ clientId: 'new', integrationIds: ['x'], adAccountIds: [], googleAdAccountIds: [] }];
    db.socialCustomer.findMany.mockResolvedValue([{ id: 'new' }]);
    const tries = [
      ...Object.entries(LINKS).map(([key, ids]) =>
        customerService.updateClientLinks(ORG, 'new', { [key]: ids, force: true })
      ),
      customerService.bulkAssign(ORG, { groups, force: true }),
    ];
    for (const run of tries) expect((await refusal(run)).status).toBe(400);
    for (const model of ['socialIntegration', 'adAccount', 'socialGoogleAdsAccount']) {
      for (const [args] of db[model].findMany.mock.calls) expect(args.where.organizationId).toBe(ORG);
      for (const [args] of db[model].updateMany.mock.calls) {
        expect(args.where).toMatchObject({ organizationId: ORG, customerId: 'new' });
      }
      expect(db[model].update).not.toHaveBeenCalled();
    }
    db.socialCustomer.findFirst.mockResolvedValue(null);
    const foreign = customerService.updateClientLinks(ORG, 'theirs', { ...LINKS, force: true });
    expect((await refusal(foreign)).status).toBe(404);
  });

  it('does not ask about what is already on this client', async () => {
    db.adAccount.findMany.mockResolvedValue([{ ...META, isAgencyAccount: true }]);
    await customerService.updateClientLinks(ORG, 'old', LINKS);
    expect(db.adAccount.updateMany).toHaveBeenCalled();
  });

  it("asks before the agency's own ad account goes to a client", async () => {
    db.adAccount.findMany.mockResolvedValue([{ ...META, customerId: null, isAgencyAccount: true }]);
    const error = await refusal(
      customerService.updateClientLinks(ORG, 'new', { adAccountIds: ['act_1'] })
    );
    expect(error.details?.moves).toEqual([
      { kind: 'meta_ad', id: 'act_1', name: 'Acme Ads', agency: true, fromClient: null },
    ]);
  });

  it('asks in the create form too, and creates after the yes', async () => {
    const body = { name: 'New', approverName: 'Pat', approverEmail: 'pat@new.test', adAccountIds: ['act_1'] };
    const error = await refusal(customerService.createClient(ORG, body));
    expect(error.details?.moves).toHaveLength(1);
    await expect(customerService.createClient(ORG, { ...body, force: true })).resolves.toEqual({
      id: 'created',
    });
  });

  it('asks about all groups of the sort screen before anything is created', async () => {
    db.adAccount.findMany.mockResolvedValue([{ ...META, customerId: null, isAgencyAccount: true }]);
    db.socialIntegration.findMany.mockResolvedValue([PAGE]);
    const empty = { integrationIds: [], adAccountIds: [], googleAdAccountIds: [] };
    const groups = [
      { ...empty, newClientName: 'One', integrationIds: ['ch-1'] },
      { ...empty, newClientName: 'Two', adAccountIds: ['act_1'] },
    ];
    const error = await refusal(customerService.bulkAssign(ORG, { groups }));
    expect(error.details?.moves).toHaveLength(2);
    expect(db.socialCustomer.create).not.toHaveBeenCalled();
    await expect(customerService.bulkAssign(ORG, { groups, force: true })).resolves.toEqual({
      created: 2,
      moved: 2,
    });
  });
});

describe('deleting a client', () => {
  it('takes the reviews of their customers along, of this client only', async () => {
    vi.clearAllMocks();
    db.socialCustomer.findFirst.mockResolvedValue({ id: 'old', name: 'Francoleone' });
    db.socialIntegration.findMany.mockResolvedValue([]);
    db.socialReelStudy.findMany.mockResolvedValue([{ fileKey: 'reels/a.mp4' }]);
    await customerService.softDeleteClient(ORG, 'old');
    const where = { organizationId: ORG, customerId: 'old' };
    expect(db.socialReviewCard.deleteMany).toHaveBeenCalledExactlyOnceWith({ where });
    // And everything of the Research page, videos included.
    expect(db.socialResearchSource.deleteMany).toHaveBeenCalledExactlyOnceWith({ where });
    expect(db.socialReelStudy.deleteMany).toHaveBeenCalledExactlyOnceWith({ where });
    expect(db.socialAiTeamJob.deleteMany).toHaveBeenCalledExactlyOnceWith({
      where: { ...where, kind: { in: ['REPORT', 'REEL', 'REEL_VERSION', 'CALENDAR'] } },
    });
    expect(removePrivate).toHaveBeenCalledExactlyOnceWith('reels/a.mp4');
  });
});

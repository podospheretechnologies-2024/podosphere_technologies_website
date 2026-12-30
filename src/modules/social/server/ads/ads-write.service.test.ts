import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  log: [] as Record<string, unknown>[],
  store: new Map<string, string>(),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/server', () => ({ after: vi.fn() }));
vi.mock('bullmq', () => ({ Worker: vi.fn(), Queue: vi.fn() }));
vi.mock('@/shared/lib/queue', () => ({ createQueueConnection: vi.fn() }));
vi.mock('@/shared/lib/crypto', () => ({
  decrypt: () => 'secret-token',
  encrypt: (v: string) => v,
}));
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({ META_GRAPH_VERSION: 'v1', META_APP_SECRET: 's' }),
}));
vi.mock('@/shared/lib/redis', () => ({
  redis: {
    set: vi.fn(async (key: string, value: string, ...rest: unknown[]) => {
      if (rest.includes('NX') && db.store.has(key)) return null;
      db.store.set(key, value);
      return 'OK';
    }),
    get: vi.fn(async (key: string) => db.store.get(key) ?? null),
    del: vi.fn(async (key: string) => Number(db.store.delete(key))),
    eval: vi.fn(async (_script: string, _keys: number, key: string, mine: string) => {
      if (db.store.get(key) !== mine) return 0;
      return Number(db.store.delete(key));
    }),
  },
}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    adAccount: { findFirst: vi.fn(), updateMany: vi.fn() },
    adEntity: { updateMany: vi.fn(async () => ({ count: 1 })) },
    adChangeLog: { create: vi.fn(), update: vi.fn(), findMany: vi.fn() },
    socialIntegration: { findFirst: vi.fn(), findMany: vi.fn() },
    user: { findMany: vi.fn(async () => []) },
  },
}));
vi.mock('../integrations/providers/meta/graph-client', async (original) => ({
  ...(await original<typeof import('../integrations/providers/meta/graph-client')>()),
  graphGet: vi.fn(),
  graphGetAll: vi.fn(),
  graphPost: vi.fn(),
  graphDelete: vi.fn(),
}));
vi.mock('../media/media.repository', () => ({ mediaRepository: { findUsable: vi.fn() } }));
vi.mock('../storage/storage.factory', () => ({
  getStorage: () => ({ read: async () => Buffer.from('picture') }),
}));

import { after } from 'next/server';
import { prisma } from '@/shared/lib/prisma';
import { redis } from '@/shared/lib/redis';
import {
  GraphApiError,
  graphDelete,
  graphGet,
  graphGetAll,
  graphPost,
} from '../integrations/providers/meta/graph-client';
import { mediaRepository } from '../media/media.repository';
import type { AdsLeadCampaignBody } from './ads.schema';
import { adsWriteService } from './ads-write.service';

type Mock = ReturnType<typeof vi.fn>;
const mock = (fn: unknown) => fn as Mock;
const scope = { organizationId: 'org-1', customerIds: 'all' as const };
const ACT = 'act_1';
const account = {
  id: 'acc',
  organizationId: 'org-1',
  customerId: 'client-a',
  externalId: ACT,
  currency: 'INR',
  accessTokenEncrypted: 'x',
};
/** What Meta holds, by id. */
let live: Record<string, Record<string, unknown>>;
const campaign = (over = {}) => ({
  id: '10',
  account_id: '1',
  name: 'Diwali',
  status: 'PAUSED',
  objective: 'OUTCOME_LEADS',
  daily_budget: '30000',
  ...over,
});
const posts = () =>
  mock(graphPost).mock.calls.map(([, path, , body]) => ({
    path,
    body: body as Record<string, unknown>,
  }));
const fail = async (work: Promise<unknown>) => {
  const error = await work.then(
    () => null,
    (reason) => reason
  );
  expect(error).not.toBeNull();
  return error as Error & { status: number };
};
/** What was written to the saved campaigns, ad sets and ads. */
const ourRow = () => mock(prisma.adEntity.updateMany).mock.calls.map(([args]) => args);
const lastLog = () => db.log[db.log.length - 1];

beforeEach(() => {
  vi.clearAllMocks();
  db.log.length = 0;
  db.store.clear();
  live = { '10': campaign() };
  mock(prisma.adAccount.findFirst).mockResolvedValue(account);
  mock(prisma.adChangeLog.create).mockImplementation(async ({ data }) => {
    const row = { id: String(db.log.length), createdAt: new Date(), ...data };
    db.log.push(row);
    return row;
  });
  mock(prisma.adChangeLog.update).mockImplementation(async ({ where, data }) =>
    Object.assign(db.log[Number(where.id)], data)
  );
  mock(prisma.adChangeLog.findMany).mockImplementation(async ({ where }) =>
    db.log.filter(
      (row) =>
        where.OR.some((either: Record<string, unknown>) =>
          Object.entries(either).every(([key, value]) => row[key] === value)
        ) && (row.createdAt as Date) >= where.createdAt.gte
    )
  );
  mock(graphGet).mockImplementation(async (_config, path: string) => {
    if (path.includes('/')) return { data: [] };
    if (!live[path]) throw new GraphApiError('Unsupported get request', 400, 100, 33);
    return live[path];
  });
  mock(graphPost).mockImplementation(async (_config, path: string, _token, body) => {
    if (live[path]) Object.assign(live[path], body);
    return { success: true };
  });
});

describe('only objects of this ad account', () => {
  const foreign = { '99': campaign({ id: '99', account_id: '2', name: 'Of another client' }) };

  it('refuses a foreign id for every change, and never sends it to Meta', async () => {
    Object.assign(live, foreign);
    const target = { kind: 'campaign' as const, id: '99' };
    const { updated, failed } = await adsWriteService.setEntityStatus(
      scope,
      ACT,
      'u',
      'campaign',
      ['99', '10'],
      'ACTIVE'
    );
    expect(updated).toEqual(['10']);
    expect(failed).toEqual([{ id: '99', error: 'Not found in this ad account' }]);
    for (const work of [
      adsWriteService.changeDailyBudget(scope, ACT, 'u', {
        ...target,
        amount: 310,
        expectedCurrent: 300,
      }),
      adsWriteService.rename(scope, ACT, 'u', { ...target, name: 'New' }),
      adsWriteService.duplicate(scope, ACT, 'u', { ...target, requestId: 'r1' }),
    ]) {
      expect((await fail(work)).status).toBe(404);
    }
    expect(posts().map((post) => post.path)).toEqual(['10']);
    // The name of the foreign campaign is not kept either.
    expect(JSON.stringify(db.log)).not.toContain('Of another client');
  });

  it('refuses an object of another kind', async () => {
    live['20'] = { id: '20', account_id: '1', name: 'Set', campaign_id: '10' };
    const work = adsWriteService.rename(scope, ACT, 'u', { kind: 'campaign', id: '20', name: 'x' });
    expect((await fail(work)).status).toBe(404);
  });

  it('refuses an ad account outside the scope before it asks Meta anything', async () => {
    mock(prisma.adAccount.findFirst).mockResolvedValue(null);
    const work = adsWriteService.setEntityStatus(scope, ACT, 'u', 'campaign', ['10'], 'ACTIVE');
    expect((await fail(work)).status).toBe(404);
    expect(mock(prisma.adAccount.findFirst).mock.calls[0][0].where).toMatchObject({
      externalId: ACT,
      organizationId: 'org-1',
    });
    expect(graphGet).not.toHaveBeenCalled();
    expect(graphPost).not.toHaveBeenCalled();
  });
});

describe('daily budget', () => {
  const to = (amount: number, expectedCurrent: number) =>
    adsWriteService.changeDailyBudget(scope, ACT, 'u', {
      kind: 'campaign',
      id: '10',
      amount,
      expectedCurrent,
    });

  it('sends paise, writes the log and changes our row, in paise as well', async () => {
    await to(360.5, 300);
    expect(posts()).toEqual([{ path: '10', body: { daily_budget: 36050 } }]);
    expect(lastLog()).toMatchObject({
      action: 'budget',
      userId: 'u',
      entityName: 'Diwali',
      before: { dailyBudget: 300 },
      after: { dailyBudget: 360.5 },
      result: 'ok',
      error: null,
    });
    expect(ourRow()).toEqual([
      {
        where: { adAccountId: 'acc', externalId: '10' },
        data: { dailyBudget: 36050, readAt: expect.any(Date) },
      },
    ]);
    // Nothing else of the account changes with a budget.
    expect(after).not.toHaveBeenCalled();
  });

  it('sends whole units for a currency without decimals', async () => {
    mock(prisma.adAccount.findFirst).mockResolvedValue({ ...account, currency: 'JPY' });
    live['10'].daily_budget = '3000';
    await to(3600, 3000);
    expect(posts()[0].body).toEqual({ daily_budget: 3600 });
    expect((await fail(to(3600.5, 3600))).status).toBe(422);
  });

  it('refuses when Meta has another budget than the person saw', async () => {
    const error = await fail(to(310, 250));
    expect(error.status).toBe(409);
    expect(error).toMatchObject({ details: { current: 300 } });
    expect(graphPost).not.toHaveBeenCalled();
    expect(lastLog()).toMatchObject({ result: 'failed', error: error.message });
  });

  it('refuses zero, negative and too many decimals, a lifetime budget and no budget', async () => {
    for (const amount of [0, -5, 300.001]) expect((await fail(to(amount, 300))).status).toBe(422);
    live['10'] = campaign({ daily_budget: undefined, lifetime_budget: '500000' });
    expect((await fail(to(310, 300))).message).toContain('lifetime budget');
    live['10'] = campaign({ daily_budget: undefined });
    expect((await fail(to(310, 300))).status).toBe(422);
    expect(graphPost).not.toHaveBeenCalled();
  });

  it('lets a budget at most double, also in steps within 24 hours', async () => {
    expect((await fail(to(600.01, 300))).status).toBe(422);
    await to(500, 300);
    // 700 is less than double 500, but more than double the 300 of this morning.
    const error = await fail(to(700, 500));
    expect(error.status).toBe(422);
    expect(error.message).toContain('up to 600 INR');
    await to(600, 500);
    await to(400, 600);
    expect(live['10'].daily_budget).toBe(40000);
    for (const row of db.log) row.createdAt = new Date(Date.now() - 25 * 60 * 60 * 1000);
    await to(700, 400);
  });

  it('has the value of before in the log when the change goes out, for the next click', async () => {
    mock(graphPost).mockImplementation(async () => {
      expect(lastLog()).toMatchObject({ before: { dailyBudget: 300 }, result: 'unsure' });
      return { success: true };
    });
    await to(500, 300);
    expect(graphPost).toHaveBeenCalledTimes(1);
  });

  it('changes nothing when the log cannot be written', async () => {
    mock(prisma.adChangeLog.create).mockRejectedValue(new Error('db down'));
    await fail(to(310, 300));
    expect(graphPost).not.toHaveBeenCalled();
  });

  it('runs one change at a time for one object', async () => {
    const results = await Promise.allSettled([to(500, 300), to(500, 300)]);
    expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(graphPost).toHaveBeenCalledTimes(1);
    expect(db.log).toHaveLength(2);
  });

  it('says so when Meta gives no clear answer, and does not send it again', async () => {
    for (const answer of [() => Promise.reject(new Error('socket hang up')), async () => ({})]) {
      mock(graphPost).mockImplementationOnce(answer);
      expect((await fail(to(310, 300))).message).toContain('may be in place');
      expect(lastLog()).toMatchObject({ result: 'unsure' });
    }
    expect(graphPost).toHaveBeenCalledTimes(2);
  });

  it('counts from the lowest budget of the last 24 hours, not from the oldest row', async () => {
    // Two changes at one moment: the row of the later one can carry the earlier time.
    const row = { entityId: '10', action: 'budget', createdAt: new Date() };
    db.log.push({ ...row, before: { dailyBudget: 600 } }, { ...row, before: { dailyBudget: 300 } });
    live['10'].daily_budget = '60000';
    expect((await fail(to(700, 600))).message).toContain('up to 600 INR');
  });
});

describe('our own rows after a change', () => {
  const change = { kind: 'campaign' as const, id: '10' };
  const setStatus = (ids: string[]) =>
    adsWriteService.setEntityStatus(scope, ACT, 'u', 'campaign', ids, 'ACTIVE');

  it('follow at once, and the lists are read once after the answer', async () => {
    live['11'] = campaign({ id: '11' });
    await setStatus(['10', '11', '99']);
    expect(ourRow().map(({ where, data }) => [where.externalId, data.status])).toEqual([
      ['10', 'ACTIVE'],
      ['11', 'ACTIVE'],
    ]);
    expect(after).toHaveBeenCalledTimes(1);
    await adsWriteService.rename(scope, ACT, 'u', { ...change, name: 'New' });
    expect(ourRow().at(-1)).toMatchObject({ data: { name: 'New' } });
    expect(after).toHaveBeenCalledTimes(1);
  });

  it('stay when Meta refuses; without a clear answer the lists are read', async () => {
    mock(graphPost).mockRejectedValueOnce(new GraphApiError('No', 400, 100));
    await setStatus(['10']);
    expect(after).not.toHaveBeenCalled();
    mock(graphPost).mockRejectedValue(new Error('socket hang up'));
    await setStatus(['10']);
    expect(after).toHaveBeenCalledTimes(1);
    await fail(adsWriteService.rename(scope, ACT, 'u', { ...change, name: 'New' }));
    expect(after).toHaveBeenCalledTimes(2);
    expect(ourRow()).toEqual([]);
  });

  it('never turn a change that Meta took into a failed one', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mock(prisma.adEntity.updateMany).mockRejectedValueOnce(new Error('database down'));
    mock(after).mockImplementationOnce(() => {
      throw new Error('outside a request');
    });
    expect(await setStatus(['10'])).toEqual({ updated: ['10'], failed: [] });
  });

  it('get the real budget of Meta when the page had an old one', async () => {
    await fail(
      adsWriteService.changeDailyBudget(scope, ACT, 'u', {
        ...change,
        amount: 310,
        expectedCurrent: 250,
      })
    );
    expect(ourRow()).toMatchObject([{ data: { dailyBudget: 30000 } }]);
  });
});

describe('log of a failed change', () => {
  it('has a row for every object when the token is missing', async () => {
    mock(prisma.adAccount.findFirst).mockResolvedValue({ ...account, accessTokenEncrypted: null });
    const { updated, failed } = await adsWriteService.setEntityStatus(
      scope,
      ACT,
      'u',
      'campaign',
      ['10', '11'],
      'ACTIVE'
    );
    expect(updated).toEqual([]);
    expect(failed.map((item) => item.id)).toEqual(['10', '11']);
    expect(db.log.map((row) => [row.entityId, row.result])).toEqual([
      ['10', 'failed'],
      ['11', 'failed'],
    ]);
    expect(graphPost).not.toHaveBeenCalled();
  });

  it("shows Meta's own explanation, without the token", async () => {
    mock(graphPost).mockRejectedValue(
      new GraphApiError(
        'Invalid parameter',
        400,
        100,
        undefined,
        undefined,
        undefined,
        'The budget is below the minimum. secret-token'
      )
    );
    const work = adsWriteService.rename(scope, ACT, 'u', { kind: 'campaign', id: '10', name: 'N' });
    expect((await fail(work)).message).toBe('Meta: The budget is below the minimum. [hidden]');
  });

  it('keeps the reason without the token', async () => {
    mock(graphPost).mockRejectedValue(
      new GraphApiError('Bad call with access_token=secret-token and secret-token', 400, 1885)
    );
    const work = adsWriteService.rename(scope, ACT, 'u', {
      kind: 'campaign',
      id: '10',
      name: 'New',
    });
    const error = await fail(work);
    expect(lastLog()).toMatchObject({
      action: 'rename',
      before: { name: 'Diwali' },
      result: 'failed',
    });
    expect(lastLog().error).toBe(error.message);
    expect(error.message).not.toContain('secret-token');
  });
});

describe('copy', () => {
  const copy = (requestId = 'r1', kind: 'campaign' | 'ad' = 'campaign') =>
    adsWriteService.duplicate(scope, ACT, 'u', { kind, id: '10', requestId });

  // In braces: vitest runs a returned function as cleanup.
  beforeEach(() => {
    mock(graphPost).mockResolvedValue({ copied_campaign_id: '11' });
  });

  it('makes a paused deep copy, once for a repeated request', async () => {
    expect(await copy()).toEqual({ id: '11', note: null });
    expect(await copy()).toEqual({ id: '11', note: null });
    expect(after).toHaveBeenCalledTimes(1);
    expect(posts()).toEqual([
      { path: '10/copies', body: { status_option: 'PAUSED', deep_copy: true } },
    ]);
    expect(lastLog()).toMatchObject({
      createdIds: [{ level: 'campaign', id: '11' }],
      result: 'ok',
      error: null,
    });
  });

  /** Campaign 10 with one ad set and one ad, and what its copy 11 holds. */
  const withParts = (copied: { sets: () => unknown[]; ads: () => unknown[] }) => {
    const edges: Record<string, () => unknown[]> = {
      '10/adsets': () => [{ id: '20', status: 'ACTIVE', daily_budget: '60000' }],
      '10/ads': () => [{ id: '30', status: 'ACTIVE' }],
      '11/adsets': copied.sets,
      '11/ads': copied.ads,
    };
    mock(graphGet).mockImplementation(async (_config, path: string) =>
      path.includes('/') ? { data: edges[path]?.() ?? [] } : live[path]
    );
    mock(graphPost).mockImplementation(async (_config, path: string) =>
      path.endsWith('/copies') ? { copied_campaign_id: '11' } : { success: true }
    );
  };
  const pausedSet = { id: '21', status: 'PAUSED', daily_budget: '60000' };
  const pausedAd = { id: '31', status: 'PAUSED' };

  it('pauses a part that came out switched on, and says so', async () => {
    withParts({ sets: () => [pausedSet], ads: () => [{ id: '31', status: 'ACTIVE' }] });
    const { note } = await copy();
    expect(note).toBe('Paused now: 1 part of the copy that came out switched on.');
    expect(posts().slice(1)).toEqual([{ path: '31', body: { status: 'PAUSED' } }]);
    expect(lastLog()).toMatchObject({ result: 'ok', error: note });
    expect(lastLog().createdIds).toMatchObject([{ id: '11' }, { id: '21' }, { id: '31' }]);
  });

  it('says plainly when the parts cannot be read or paused, and makes no second copy', async () => {
    const unread = () => {
      throw new Error('timeout');
    };
    for (const sets of [unread, () => []]) {
      withParts({ sets, ads: () => [pausedAd] });
      const { id, note } = await copy(`r-${sets === unread}`);
      expect(id).toBe('11');
      expect(note).toContain('Could not check that everything in the copy is paused.');
      expect(lastLog()).toMatchObject({ result: 'unsure', error: note });
    }
    withParts({ sets: () => [pausedSet], ads: () => [{ id: '31', status: 'ACTIVE' }] });
    mock(graphPost).mockImplementation(async (_config, path: string) =>
      path.endsWith('/copies') ? { copied_campaign_id: '11' } : { success: false }
    );
    const { note } = await copy('r3');
    expect(note).toContain('Could not pause 1 part of the copy (31)');
    expect(lastLog()).toMatchObject({ result: 'unsure', error: note });
  });

  it('keeps the budget limit for the copy and for the ad sets in it', async () => {
    const budget = (kind: 'campaign' | 'adset', id: string, amount: number, now: number) =>
      adsWriteService.changeDailyBudget(scope, ACT, 'u', {
        kind,
        id,
        amount,
        expectedCurrent: now,
      });
    // Both were raised from 300 to 600 today, and then copied.
    const row = { action: 'budget', createdAt: new Date(), before: { dailyBudget: 300 } };
    db.log.push({ ...row, entityId: '10' }, { ...row, entityId: '20' });
    live['10'].daily_budget = '60000';
    live['11'] = campaign({ id: '11', daily_budget: '60000' });
    live['21'] = {
      id: '21',
      account_id: '1',
      name: 'Set',
      campaign_id: '11',
      billing_event: 'IMPRESSIONS',
      daily_budget: '60000',
    };
    withParts({ sets: () => [pausedSet], ads: () => [pausedAd] });
    await copy();
    expect((await fail(budget('campaign', '11', 1200, 600))).message).toContain('up to 600 INR');
    expect((await fail(budget('adset', '21', 1200, 600))).message).toContain('up to 600 INR');
    // Not by lowering it first either.
    await budget('adset', '21', 500, 600);
    live['21'].daily_budget = '50000';
    expect((await fail(budget('adset', '21', 1000, 500))).message).toContain('up to 600 INR');
  });

  it('answers with the copy when the log fails after it was made', async () => {
    mock(prisma.adChangeLog.update).mockRejectedValue(new Error('db down'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await copy()).toEqual({ id: '11', note: null });
    expect(await copy()).toEqual({ id: '11', note: null });
    expect(graphPost).toHaveBeenCalledTimes(1);
  });

  it('makes one copy for two clicks at the same moment, also from two tabs', async () => {
    const results = await Promise.allSettled([copy('r1'), copy('r1'), copy('r2')]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(graphPost).toHaveBeenCalledTimes(1);
  });

  it('refuses more than three children', async () => {
    mock(graphGet).mockImplementation(async (_config, path: string) =>
      path.includes('/') ? { data: [{ id: '1' }, { id: '2' }] } : live[path]
    );
    const error = await fail(copy());
    expect(error.status).toBe(422);
    expect(error.message).toBe('This one is too large to copy here. Copy it in Meta Ads Manager.');
    expect(graphPost).not.toHaveBeenCalled();
  });

  it('keeps refusing the same request after an unclear answer, and allows it after a clear no', async () => {
    mock(graphPost).mockRejectedValueOnce(new GraphApiError('Service unavailable', 503, 2));
    expect((await fail(copy())).message).toContain('may be a paused copy');
    expect(lastLog()).toMatchObject({ result: 'unsure' });
    await fail(copy());
    expect(graphPost).toHaveBeenCalledTimes(1);

    mock(graphPost).mockRejectedValueOnce(new GraphApiError('Invalid parameter', 400, 100));
    await fail(copy('r2'));
    expect(await copy('r2')).toMatchObject({ id: '11' });
  });

  it('creates nothing when double clicks cannot be checked', async () => {
    mock(redis.set).mockRejectedValueOnce(new Error('redis down'));
    expect((await fail(copy())).status).toBe(503);
    expect(graphPost).not.toHaveBeenCalled();
  });
});

describe('new lead campaign', () => {
  const input: AdsLeadCampaignBody = {
    requestId: 'r1',
    pageId: '500',
    formId: '600',
    name: 'Diwali leads',
    dailyBudget: 300,
    countries: ['IN'],
    ageMin: 21,
    ageMax: 55,
    message: 'Text',
    headline: 'Head',
    mediaId: 'm1',
    button: 'SIGN_UP',
    notSpecialCategory: true,
    confirm: true,
  };
  const create = (over: Partial<AdsLeadCampaignBody> = {}) =>
    adsWriteService.createLeadCampaign(scope, ACT, 'u', { ...input, ...over });
  const IDS: Record<string, string> = {
    campaigns: 'c1',
    adsets: 's1',
    adcreatives: 'cr1',
    ads: 'a1',
  };
  const edges = () => posts().map((post) => post.path.split('/')[1]);
  /** Meta that answers this edge in another way. */
  const metaWith = (edge = '', answer: () => Promise<unknown> = async () => ({})) =>
    mock(graphPost).mockImplementation(async (_config, path: string) => {
      const name = path.split('/')[1];
      if (name === edge) return answer();
      return name === 'adimages' ? { images: { bytes: { hash: 'h1' } } } : { id: IDS[name] };
    });

  beforeEach(() => {
    metaWith();
    mock(graphDelete).mockResolvedValue({ success: true });
    mock(prisma.socialIntegration.findFirst).mockResolvedValue({
      internalId: '500',
      name: 'Page',
      accessToken: 'x',
    });
    mock(graphGetAll).mockResolvedValue([{ id: '600', name: 'Form', status: 'ACTIVE' }]);
    mock(mediaRepository.findUsable).mockResolvedValue({
      type: 'IMAGE',
      name: 'a.jpg',
      mimeType: 'image/jpeg',
      customerId: 'client-a',
    });
  });

  it('creates every part paused, with the budget in paise', async () => {
    expect(await create()).toEqual({ campaignId: 'c1', adsetId: 's1', adId: 'a1' });
    expect(edges()).toEqual(['adimages', 'campaigns', 'adsets', 'adcreatives', 'ads']);
    const body = Object.fromEntries(posts().map((post) => [post.path.split('/')[1], post.body]));
    for (const edge of ['campaigns', 'adsets', 'ads']) expect(body[edge].status).toBe('PAUSED');
    expect(JSON.stringify(body)).not.toContain('ACTIVE');
    expect(body.campaigns).toMatchObject({ objective: 'OUTCOME_LEADS', special_ad_categories: [] });
    expect(body.adsets).toMatchObject({
      daily_budget: 30000,
      campaign_id: 'c1',
      promoted_object: { page_id: '500' },
      targeting: { geo_locations: { countries: ['IN'] }, age_min: 21, age_max: 55 },
    });
    expect(body.ads).toMatchObject({ adset_id: 's1', creative: { creative_id: 'cr1' } });
    expect(lastLog()).toMatchObject({
      entityId: 'c1',
      result: 'ok',
      after: { notSpecialCategory: true },
    });
    expect(lastLog().createdIds).toHaveLength(5);
  });

  it('creates once for a double click and for a retry', async () => {
    const [first, second] = await Promise.allSettled([create(), create()]);
    expect([first.status, second.status].sort()).toEqual(['fulfilled', 'rejected']);
    expect(await create()).toMatchObject({ campaignId: 'c1' });
    expect(edges().filter((edge) => edge === 'campaigns')).toHaveLength(1);
    // Same request with other details: never answered as if those were created.
    expect((await fail(create({ dailyBudget: 900 }))).status).toBe(409);
  });

  it('names every part in the log right after it was made, also for a crash', async () => {
    const known: unknown[] = [];
    const meta = vi.mocked(graphPost).getMockImplementation()!;
    vi.mocked(graphPost).mockImplementation(async (...args) => {
      known.push(((lastLog().createdIds ?? []) as { id: string }[]).map((made) => made.id));
      expect(lastLog()).toMatchObject({ result: 'unsure', error: 'Not finished' });
      return meta(...args);
    });
    await create();
    // adimages, campaigns, adsets, adcreatives, ads
    expect(known).toEqual([[], [], ['h1', 'c1'], ['h1', 'c1', 's1'], ['h1', 'c1', 's1', 'cr1']]);
  });

  it('takes everything back when the log cannot be written halfway', async () => {
    mock(prisma.adChangeLog.update).mockRejectedValueOnce(new Error('db down'));
    await fail(create());
    expect(edges()).toEqual(['adimages', 'campaigns']);
    expect(mock(graphDelete).mock.calls.map(([, id]) => id)).toEqual(['c1']);
  });

  it('deletes in reverse order only what it made when a step fails, and never the creative', async () => {
    metaWith('ads', () => Promise.reject(new GraphApiError('Invalid parameter', 400, 100)));
    expect((await fail(create())).message).toContain('Invalid parameter');
    expect(mock(graphDelete).mock.calls.map(([, id]) => id)).toEqual(['s1', 'c1']);
    expect(lastLog()).toMatchObject({
      result: 'failed',
      createdIds: [
        { level: 'image', id: 'h1' },
        { level: 'creative', id: 'cr1' },
      ],
    });
    metaWith();
    expect(await create()).toMatchObject({ campaignId: 'c1' });
  });

  it('names what could not be deleted, and does not start again with the same request', async () => {
    metaWith('ads', () => Promise.reject(new Error('timeout')));
    mock(graphDelete).mockImplementation(async (_config, id) => ({ success: id !== 'c1' }));
    const error = await fail(create());
    expect(error.message).toContain('campaign c1');
    expect(error.message).not.toContain('s1');
    expect(error.message).not.toContain('cr1');
    expect(lastLog()).toMatchObject({
      result: 'partial',
      createdIds: [
        { level: 'image', id: 'h1' },
        { level: 'creative', id: 'cr1' },
        { level: 'campaign', id: 'c1' },
      ],
    });
    const before = mock(graphPost).mock.calls.length;
    await fail(create());
    expect(graphPost).toHaveBeenCalledTimes(before);
  });

  it('checks Page, form, picture and budget before anything exists in Meta', async () => {
    expect((await fail(create({ dailyBudget: 300.001 }))).status).toBe(422);
    mock(mediaRepository.findUsable).mockResolvedValue({
      type: 'IMAGE',
      name: 'b',
      customerId: 'client-b',
    });
    expect((await fail(create())).status).toBe(404);
    mock(graphGetAll).mockResolvedValue([{ id: '600', status: 'ARCHIVED' }]);
    expect((await fail(create())).status).toBe(422);
    mock(prisma.socialIntegration.findFirst).mockResolvedValue(null);
    expect((await fail(create())).status).toBe(404);
    expect(mock(prisma.socialIntegration.findFirst).mock.calls[0][0].where).toMatchObject({
      organizationId: 'org-1',
      customerId: 'client-a',
      internalId: '500',
    });
    expect(graphPost).not.toHaveBeenCalled();
    expect(db.log.map((row) => row.result)).toEqual(['failed', 'failed', 'failed', 'failed']);
  });
});

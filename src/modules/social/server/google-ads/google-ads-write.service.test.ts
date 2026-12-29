import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  log: [] as Record<string, unknown>[],
  store: new Map<string, string>(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/crypto', () => ({
  decrypt: () => 'secret-token',
  encrypt: (value: string) => value,
}));
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({ GOOGLE_ADS_CLIENT_ID: 'id', GOOGLE_ADS_CLIENT_SECRET: 'client-secret' }),
}));
vi.mock('@/shared/lib/redis', () => ({
  redis: {
    set: vi.fn(async (key: string, value: string) => {
      if (db.store.has(key)) return null;
      db.store.set(key, value);
      return 'OK';
    }),
    eval: vi.fn(async (_script: string, _keys: number, key: string, mine: string) =>
      db.store.get(key) === mine ? Number(db.store.delete(key)) : 0
    ),
  },
}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialGoogleAdsAccount: { findFirst: vi.fn() },
    adChangeLog: { create: vi.fn(), update: vi.fn(), findMany: vi.fn() },
    user: { findMany: vi.fn(async () => []) },
    socialGoogleAdsEntity: { updateMany: vi.fn(async () => ({ count: 1 })) },
    socialSavedAnswer: { findMany: vi.fn(async () => []), updateMany: vi.fn() },
  },
}));

import { prisma } from '@/shared/lib/prisma';
import { googleAdsWriteService } from './google-ads-write.service';

const mock = (fn: unknown) => fn as ReturnType<typeof vi.fn>;
const scope = { organizationId: 'org-1', customerIds: ['client-a'] };
const ID = '1234567890';
const account = {
  id: 'row-1',
  organizationId: 'org-1',
  customerId: 'client-a',
  googleCustomerId: ID,
  loginCustomerId: '9999999999',
  currency: 'INR',
  connection: { id: 'c', accessToken: 'x', refreshToken: 'y', tokenExpiration: null },
};

/** What Google holds. */
let campaign: { resourceName: string; id: string; name: string; status: string } | null;
let budget: Record<string, unknown>;
let unit: string | undefined;
type Call = {
  url: string;
  body: { mutateOperations: Record<string, unknown>[]; validateOnly: boolean };
};
let mutates: Call[];
let queries: string[];
/** Answers of the mutate endpoint, for the check and for the real call. */
let onMutate: (validateOnly: boolean) => Promise<Response> | Response;
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
const refusal = (message: string, status = 400) =>
  json({ error: { message: 'x', details: [{ errors: [{ message }] }] } }, status);

const real = () => mutates.filter((call) => !call.body.validateOnly);
const lastLog = () => db.log[db.log.length - 1];
const fail = async (work: Promise<unknown>) => {
  const error = await work.then(
    () => null,
    (reason) => reason
  );
  expect(error).not.toBeNull();
  return error as Error & { status: number; details?: unknown };
};

beforeEach(() => {
  vi.clearAllMocks();
  db.log.length = 0;
  db.store.clear();
  mutates = [];
  queries = [];
  unit = '10000';
  campaign = {
    resourceName: `customers/${ID}/campaigns/10`,
    id: '10',
    name: 'Diwali',
    status: 'PAUSED',
  };
  budget = {
    resourceName: `customers/${ID}/campaignBudgets/77`,
    amountMicros: '300000000',
    explicitlyShared: false,
    period: 'DAILY',
    referenceCount: '1',
  };
  onMutate = (validateOnly) =>
    json(
      validateOnly
        ? {}
        : { mutateOperationResponses: [{ anyResult: { resourceName: `customers/${ID}/x/10~55` } }] }
    );
  mock(prisma.socialGoogleAdsAccount.findFirst).mockResolvedValue(account);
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
        row.adAccountId === where.adAccountId &&
        row.organizationId === where.organizationId &&
        where.OR.some((either: Record<string, unknown>) =>
          Object.entries(either).every(([key, value]) => row[key] === value)
        ) &&
        (row.createdAt as Date) >= where.createdAt.gte
    )
  );
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      if (url.endsWith(':mutate')) {
        mutates.push({ url, body });
        const answer = await onMutate(body.validateOnly);
        const change = body.mutateOperations[0].campaignBudgetOperation;
        if (answer.ok && change && !body.validateOnly) {
          budget.amountMicros = String(change.update.amountMicros);
        }
        return answer;
      }
      queries.push(body.query);
      if (body.query.includes('FROM currency_constant')) {
        return json([{ results: [{ currencyConstant: { billableUnitMicros: unit } }] }]);
      }
      if (body.query.includes('FROM ad_group_ad ')) {
        const ad = { id: '30', responsiveSearchAd: { headlines: [{ text: 'Best sweets' }] } };
        const resourceName = `customers/${ID}/adGroupAds/20~30`;
        return json([{ results: [{ adGroupAd: { resourceName, status: 'ENABLED', ad } }] }]);
      }
      if (body.query.includes('FROM ad_group ')) {
        const adGroup = {
          resourceName: `customers/${ID}/adGroups/20`,
          id: '20',
          name: 'Sweets',
          status: 'ENABLED',
        };
        return json([{ results: [{ adGroup }] }]);
      }
      return json([{ results: campaign ? [{ campaign, campaignBudget: budget }] : [] }]);
    })
  );
});

describe('pause and turn on', () => {
  const set = (kind: 'campaign' | 'ad_group' | 'ad', id: string, status: 'ACTIVE' | 'PAUSED') =>
    googleAdsWriteService.setStatus(scope, ID, 'u', { kind, id, status });

  it('lets Google check the change first, then sends the same operation once', async () => {
    await set('campaign', '10', 'ACTIVE');
    const operation = {
      campaignOperation: {
        updateMask: 'status',
        update: { resourceName: `customers/${ID}/campaigns/10`, status: 'ENABLED' },
      },
    };
    const url = `https://googleads.googleapis.com/v24/customers/${ID}/googleAds:mutate`;
    expect(mutates).toEqual([
      { url, body: { mutateOperations: [operation], validateOnly: true } },
      { url, body: { mutateOperations: [operation], validateOnly: false } },
    ]);
    expect(lastLog()).toMatchObject({
      adAccountId: `google:${ID}`,
      organizationId: 'org-1',
      userId: 'u',
      action: 'status',
      level: 'campaign',
      entityName: 'Diwali',
      before: { status: 'PAUSED' },
      after: { status: 'ACTIVE' },
      result: 'ok',
      error: null,
    });
  });

  it('uses the resource name of Google for an ad group and an ad', async () => {
    await set('ad_group', '20', 'PAUSED');
    await set('ad', '30', 'PAUSED');
    expect(real().map((call) => call.body.mutateOperations[0])).toEqual([
      {
        adGroupOperation: {
          updateMask: 'status',
          update: { resourceName: `customers/${ID}/adGroups/20`, status: 'PAUSED' },
        },
      },
      {
        adGroupAdOperation: {
          updateMask: 'status',
          update: { resourceName: `customers/${ID}/adGroupAds/20~30`, status: 'PAUSED' },
        },
      },
    ]);
    expect(lastLog()).toMatchObject({ level: 'ad', entityName: 'Best sweets' });
  });

  it('refuses what is not in this account, also when Google would name another one', async () => {
    const foreign = { ...campaign!, resourceName: 'customers/5555555555/campaigns/10' };
    for (const held of [null, foreign, { ...campaign!, id: '11' }]) {
      campaign = held;
      expect((await fail(set('campaign', '10', 'ACTIVE'))).status).toBe(404);
    }
    expect((await fail(set('campaign', '10 OR campaign.id > 0', 'ACTIVE'))).status).toBe(404);
    expect(mutates).toEqual([]);
    expect(lastLog()).toMatchObject({ result: 'failed' });
  });

  it('refuses an account outside the scope before it asks Google anything', async () => {
    mock(prisma.socialGoogleAdsAccount.findFirst).mockResolvedValue(null);
    expect((await fail(set('campaign', '10', 'ACTIVE'))).status).toBe(404);
    expect(mock(prisma.socialGoogleAdsAccount.findFirst).mock.calls[0][0].where).toEqual({
      googleCustomerId: ID,
      organizationId: 'org-1',
      customerId: { in: ['client-a'] },
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('does not send the change when the check says no, and keeps the token out of the reason', async () => {
    onMutate = () => refusal('Not allowed for secret-token');
    const error = await fail(set('campaign', '10', 'ACTIVE'));
    expect(error.message).toBe('Google Ads: Not allowed for [hidden]');
    expect(real()).toEqual([]);
    expect(lastLog()).toMatchObject({ result: 'failed', error: error.message });
    expect(JSON.stringify(db.log)).not.toContain('secret');
  });

  it('does not send the change when the check gets no answer', async () => {
    onMutate = () => Promise.reject(new Error('socket hang up'));
    expect((await fail(set('campaign', '10', 'ACTIVE'))).message).toContain('Nothing was changed');
    expect(real()).toEqual([]);
    expect(lastLog()).toMatchObject({ result: 'failed' });
  });

  it('is unsure, and never sends it again, when the real call gives no clear answer', async () => {
    const answers = [
      () => Promise.reject(new Error('socket hang up')),
      () => refusal('Internal error', 500),
      () => refusal('Deadline exceeded', 504),
      () => refusal('Cancelled', 499),
      () => json({}),
      () => new Response('not json'),
    ];
    for (const answer of answers) {
      mutates = [];
      onMutate = (validateOnly) => (validateOnly ? json({}) : answer());
      expect((await fail(set('campaign', '10', 'ACTIVE'))).message).toContain('may be in place');
      expect(real()).toHaveLength(1);
      expect(lastLog()).toMatchObject({ result: 'unsure' });
    }
  });

  it('is a plain failure when Google refuses the real call', async () => {
    onMutate = (validateOnly) =>
      validateOnly ? json({}) : refusal('Someone else changed it', 409);
    expect((await fail(set('campaign', '10', 'ACTIVE'))).message).toContain('Someone else');
    expect(lastLog()).toMatchObject({ result: 'failed' });
  });

  it('changes nothing when the log cannot be written', async () => {
    mock(prisma.adChangeLog.create).mockRejectedValue(new Error('db down'));
    await fail(set('campaign', '10', 'ACTIVE'));
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('daily budget', () => {
  const to = (amount: number, expectedCurrent: number) =>
    googleAdsWriteService.changeDailyBudget(scope, ID, 'u', { id: '10', amount, expectedCurrent });

  it('sends exact micros to the budget of the campaign and logs both amounts', async () => {
    await to(360.35, 300);
    expect(real()[0].body.mutateOperations).toEqual([
      {
        campaignBudgetOperation: {
          updateMask: 'amount_micros',
          update: { resourceName: `customers/${ID}/campaignBudgets/77`, amountMicros: 360350000 },
        },
      },
    ]);
    expect(lastLog()).toMatchObject({
      action: 'budget',
      before: { dailyBudget: 300 },
      after: { dailyBudget: 360.35 },
      result: 'ok',
    });
    // 19.99 * 1,000,000 is not a whole number on a computer.
    budget.amountMicros = '20000000';
    db.log.length = 0;
    await to(19.99, 20);
    expect(budget.amountMicros).toBe('19990000');
  });

  it('never touches a shared budget, or one that Google does not call its own', async () => {
    for (const over of [
      { explicitlyShared: true },
      { explicitlyShared: undefined },
      { referenceCount: '2' },
    ]) {
      const before = { ...budget };
      Object.assign(budget, over);
      expect((await fail(to(310, 300))).status).toBe(422);
      budget = before;
    }
    expect(mutates).toEqual([]);
  });

  it('says when several campaigns share the budget', async () => {
    budget.explicitlyShared = true;
    expect((await fail(to(310, 300))).message).toContain('shared by several campaigns');
  });

  it('refuses a total budget and a campaign without a daily amount', async () => {
    for (const over of [{ period: 'CUSTOM_PERIOD' }, { amountMicros: undefined }]) {
      const before = { ...budget };
      Object.assign(budget, over);
      expect((await fail(to(310, 300))).message).toContain('no daily budget');
      budget = before;
    }
    expect(mutates).toEqual([]);
  });

  it('refuses when Google has another budget than the person saw', async () => {
    const error = await fail(to(310, 250));
    expect(error.status).toBe(409);
    expect(error.details).toEqual({ current: 300 });
    expect(mutates).toEqual([]);
    expect(lastLog()).toMatchObject({ result: 'failed', before: { dailyBudget: 300 } });
  });

  it('refuses zero, negative and amounts finer than the currency', async () => {
    for (const amount of [0, -5, NaN, Infinity, 300.001, 300.0000004]) {
      expect((await fail(to(amount, 300))).status).toBe(422);
    }
    unit = '1000000';
    expect((await fail(to(310.5, 300))).message).toContain('steps of 1 INR');
    unit = undefined;
    expect((await fail(to(310, 300))).message).toContain('Nothing was changed');
    expect(mutates).toEqual([]);
  });

  it('lets a budget at most double, also in steps within 24 hours', async () => {
    expect((await fail(to(600.01, 300))).status).toBe(422);
    await to(500, 300);
    // 700 is less than double 500, but more than double the 300 of this morning.
    expect((await fail(to(700, 500))).message).toContain('up to 600 INR');
    await to(600, 500);
    // Lowering is always fine.
    await to(400, 600);
    expect(budget.amountMicros).toBe('400000000');
    for (const row of db.log) row.createdAt = new Date(Date.now() - 25 * 60 * 60 * 1000);
    await to(700, 400);
  });

  it('keeps the limit when the account was connected again in between', async () => {
    await to(600, 300);
    mock(prisma.socialGoogleAdsAccount.findFirst).mockResolvedValue({ ...account, id: 'row-2' });
    expect((await fail(to(1200, 600))).message).toContain('up to 600 INR');
  });

  it('has the old budget in the log before the change goes out, for the next click', async () => {
    onMutate = (validateOnly) => {
      expect(lastLog()).toMatchObject({ before: { dailyBudget: 300 }, result: 'unsure' });
      return json(
        validateOnly
          ? {}
          : { mutateOperationResponses: [{ r: { resourceName: 'customers/1/x/1' } }] }
      );
    };
    await to(500, 300);
    expect(mutates).toHaveLength(2);
  });

  it('runs one change at a time for one campaign', async () => {
    const results = await Promise.allSettled([to(500, 300), to(500, 300)]);
    expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(real()).toHaveLength(1);
    expect(db.log).toHaveLength(2);
  });
});

describe('exclude a search term', () => {
  const exclude = (level: 'campaign' | 'ad_group', id: string) =>
    googleAdsWriteService.excludeTerm(scope, ID, 'u', {
      level,
      id,
      term: 'free sweets',
      matchType: 'EXACT',
    });

  it('makes a negative keyword, never a normal one, and logs its id', async () => {
    await exclude('campaign', '10');
    await exclude('ad_group', '20');
    const keyword = { text: 'free sweets', matchType: 'EXACT' };
    expect(real().map((call) => call.body.mutateOperations)).toEqual([
      [
        {
          campaignCriterionOperation: {
            create: { campaign: `customers/${ID}/campaigns/10`, negative: true, keyword },
          },
        },
      ],
      [
        {
          adGroupCriterionOperation: {
            create: { adGroup: `customers/${ID}/adGroups/20`, negative: true, keyword },
          },
        },
      ],
    ]);
    expect(lastLog()).toMatchObject({
      action: 'exclude_term',
      level: 'ad_group',
      entityName: 'Sweets',
      after: { term: 'free sweets', matchType: 'EXACT' },
      createdIds: [{ level: 'negative', id: '10~55' }],
      result: 'ok',
    });
  });

  it('refuses a campaign that is not in this account', async () => {
    campaign = null;
    expect((await fail(exclude('campaign', '10'))).status).toBe(404);
    expect(mutates).toEqual([]);
  });
});

describe('the saved numbers after a change', () => {
  const entity = mock(prisma.socialGoogleAdsEntity.updateMany);
  const rows = mock(prisma.socialSavedAnswer.findMany);
  const updated = mock(prisma.socialSavedAnswer.updateMany);
  const pause = (kind: 'campaign' | 'ad', id: string) =>
    googleAdsWriteService.setStatus(scope, ID, 'u', { kind, id, status: 'PAUSED' });

  it('has the new status and budget at once, under the id of our own account', async () => {
    rows.mockResolvedValueOnce([
      {
        id: 's1',
        payload: {
          rows: [
            { id: '10', status: 'ACTIVE' },
            { id: '9', status: 'ACTIVE' },
          ],
        },
      },
    ]);
    await pause('campaign', '10');
    await pause('ad', '30');
    await googleAdsWriteService.changeDailyBudget(scope, ID, 'u', {
      id: '10',
      amount: 360.35,
      expectedCurrent: 300,
    });
    expect(entity.mock.calls.map(([call]) => [call.where, call.data])).toEqual([
      [
        { accountId: 'row-1', level: 'campaign', externalId: '10' },
        { status: 'PAUSED', readAt: expect.any(Date) },
      ],
      [
        { accountId: 'row-1', level: 'ad', externalId: '20~30' },
        { status: 'PAUSED', readAt: expect.any(Date) },
      ],
      [
        { accountId: 'row-1', level: 'campaign', externalId: '10' },
        { budgetMicros: BigInt(360_350_000), readAt: expect.any(Date) },
      ],
    ]);
    expect(updated.mock.calls[0][0].data.payload.rows).toEqual([
      { id: '10', status: 'PAUSED' },
      { id: '9', status: 'ACTIVE' },
    ]);
  });

  it('has the budget of Google after a "refresh the page and try again"', async () => {
    await fail(
      googleAdsWriteService.changeDailyBudget(scope, ID, 'u', {
        id: '10',
        amount: 310,
        expectedCurrent: 250,
      })
    );
    expect(entity.mock.calls[0][0].data).toMatchObject({ budgetMicros: BigInt(300_000_000) });
  });

  it('has what Google says after a change without a clear answer, and sends nothing again', async () => {
    const budgetTo = (amount: number) =>
      googleAdsWriteService.changeDailyBudget(scope, ID, 'u', {
        id: '10',
        amount,
        expectedCurrent: 300,
      });
    onMutate = (validateOnly) => {
      if (validateOnly) return json({});
      campaign!.status = 'ENABLED';
      budget.amountMicros = '310000000';
      throw new Error('socket hang up');
    };
    const turnOn = { kind: 'campaign', id: '10', status: 'ACTIVE' } as const;
    rows.mockResolvedValueOnce([{ id: 's1', payload: { rows: [{ id: '10', status: 'PAUSED' }] } }]);
    await fail(googleAdsWriteService.setStatus(scope, ID, 'u', turnOn));
    expect(entity.mock.calls[0][0].data).toMatchObject({ status: 'ENABLED' });
    expect(updated.mock.calls[0][0].data.payload.rows).toEqual([{ id: '10', status: 'ACTIVE' }]);
    budget.amountMicros = '300000000';
    await fail(budgetTo(310));
    expect(entity.mock.calls[1][0].data).toMatchObject({ budgetMicros: BigInt(310_000_000) });
    expect(real()).toHaveLength(2);
    expect(db.log.map((row) => row.result)).toEqual(['unsure', 'unsure']);

    // The change did not go in: the old value, not the wanted one.
    entity.mockClear();
    budget.amountMicros = '300000000';
    onMutate = (validateOnly) => (validateOnly ? json({}) : refusal('Internal error', 500));
    await fail(budgetTo(320));
    expect(entity.mock.calls[0][0].data).toMatchObject({ budgetMicros: BigInt(300_000_000) });
  });

  it('keeps the same error when Google cannot be read back either', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    onMutate = (validateOnly) => {
      if (validateOnly) return json({});
      vi.mocked(fetch).mockRejectedValue(new Error('socket hang up'));
      throw new Error('socket hang up');
    };
    expect((await fail(pause('campaign', '10'))).message).toContain('may be in place');
    expect(entity).not.toHaveBeenCalled();
    expect(real()).toHaveLength(1);
    expect(lastLog()).toMatchObject({ result: 'unsure' });
  });

  it('marks the excluded term in the saved tables', async () => {
    const row = { term: 'free sweets', campaignId: '10', adGroupId: '20', status: 'NONE' };
    const other = { ...row, campaignId: '11' };
    rows.mockResolvedValueOnce([{ id: 's1', payload: { rows: [row, other] } }]);
    await googleAdsWriteService.excludeTerm(scope, ID, 'u', {
      level: 'campaign',
      id: '10',
      term: 'free sweets',
      matchType: 'EXACT',
    });
    expect(updated.mock.calls[0][0].data.payload.rows).toEqual([
      { ...row, status: 'EXCLUDED' },
      other,
    ]);
  });

  it('stays as it was when Google refused, and never turns a done change into an error', async () => {
    onMutate = () => refusal('Not allowed');
    await fail(pause('campaign', '10'));
    expect(entity).not.toHaveBeenCalled();

    onMutate = (validateOnly) =>
      json(validateOnly ? {} : { mutateOperationResponses: [{ r: { resourceName: 'x/1' } }] });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    entity.mockRejectedValueOnce(new Error('db down'));
    expect(await pause('campaign', '10')).toEqual({ id: '10', status: 'PAUSED' });
    expect(lastLog()).toMatchObject({ result: 'ok' });
  });
});

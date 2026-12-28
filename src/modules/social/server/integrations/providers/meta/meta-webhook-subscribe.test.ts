import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/access', () => ({ getAccess: vi.fn() }));
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({
    META_GRAPH_VERSION: 'v1',
    META_APP_ID: 'app',
    META_APP_SECRET: 'secret',
    META_WEBHOOK_VERIFY_TOKEN: 'verify',
    APP_URL: 'https://app.example/',
  }),
}));
vi.mock('@/shared/lib/crypto', () => ({ decrypt: (text: string) => `plain-${text}` }));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialIntegration: { findFirst: vi.fn(), findMany: vi.fn() },
    socialSyncState: { upsert: vi.fn() },
    adAccount: { findMany: vi.fn() },
  },
}));

import { prisma } from '@/shared/lib/prisma';
import {
  subscribeAdAccountApps,
  subscribeAppPageAndInstagramWebhooks,
  subscribePageApps,
  subscribeScopedAdAccounts,
  subscribeScopedMetaPages,
  trySubscribePageAfterConnect,
  unsubscribePageApps,
} from './meta-webhook-subscribe';

const db = prisma as unknown as Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const fetchMock = vi.fn();
const CORE = ['feed', 'messages', 'leadgen'];

/** Fields of each subscribe call, in order. */
const asked = () =>
  fetchMock.mock.calls
    .map(([, init]) => (init?.body as URLSearchParams | undefined)?.get('subscribed_fields'))
    .filter((fields): fields is string => Boolean(fields))
    .map((fields) => fields.split(','));

const graphError = (message: string, code = 100, status = 400) =>
  Response.json({ error: { message, code } }, { status });

/** What our app gets from the Page now. */
let current: string[] = [];
const isRead = (init?: RequestInit) => !init?.method;
const readAnswer = () => Response.json({ data: [{ id: 'app', subscribed_fields: current }] });
/** Calls that change something at Meta. */
const changes = () => fetchMock.mock.calls.filter(([, init]) => init?.method);

/** Meta, refusing every call that has one of these fields. */
function refuse(fields: string[], message = () => 'Invalid parameter') {
  fetchMock.mockImplementation(async (_url: string, init: RequestInit) => {
    if (isRead(init)) return readAnswer();
    const wanted = ((init.body as URLSearchParams).get('subscribed_fields') ?? '').split(',');
    return wanted.some((field) => fields.includes(field))
      ? graphError(message())
      : Response.json({ success: true });
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  current = [];
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

describe('subscribing a Page', () => {
  it('asks for everything in one call', async () => {
    refuse([]);
    const result = await subscribePageApps('1', 'token');
    expect(result).toMatchObject({ ok: true, target: 'page:1', refused: [] });
    expect(result.accepted).toEqual(expect.arrayContaining([...CORE, 'mention', 'message_reads']));
    expect(changes()).toHaveLength(1);
  });

  it('leaves out the field Meta names, in one more call', async () => {
    refuse(['message_reads'], () => 'To subscribe to the message_reads field, you need X');
    const result = await subscribePageApps('1', 'token');
    expect(result).toMatchObject({ ok: true, refused: ['message_reads'] });
    expect(result.accepted).toContain('message_deliveries');
    expect(changes()).toHaveLength(2);
  });

  it('finds the refused groups when Meta names none, and always sends the core fields', async () => {
    refuse(['ratings', 'message_edits']);
    const result = await subscribePageApps('1', 'token');
    expect(result.refused).toEqual(['ratings', 'message_edits']);
    expect(result.accepted).toEqual(expect.arrayContaining([...CORE, 'mention', 'leadgen_update']));
    for (const fields of asked()) expect(fields).toEqual(expect.arrayContaining(CORE));
    expect(changes().length).toBeLessThanOrEqual(9);
  });

  it('keeps messages, comments and leads when every extra is refused', async () => {
    refuse([
      'mention',
      'ratings',
      'messaging_postbacks',
      'message_reactions',
      'message_reads',
      'message_edits',
      'leadgen_update',
    ]);
    const result = await subscribePageApps('1', 'token');
    expect(result).toMatchObject({ ok: true, accepted: CORE });
    expect(asked().at(-1)).toEqual(CORE);
  });

  it('does not try field by field with a dead token, and never shows the token', async () => {
    fetchMock.mockImplementation(async () => graphError('Malformed access token my-token', 190));
    const result = await subscribePageApps('1', 'my-token');
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain('my-token');
    expect(changes()).toHaveLength(0);
  });

  it('keeps the fields that are there, also ones we never ask for', async () => {
    current = [...CORE, 'conversations'];
    refuse(['ratings'], () => 'ratings is not allowed');
    const result = await subscribePageApps('1', 'token');
    expect(result).toMatchObject({ ok: true, refused: ['ratings'] });
    for (const fields of asked()) expect(fields).toEqual(expect.arrayContaining(current));
  });

  it('leaves the Page as it is when a weaker login may not have what is there', async () => {
    current = [...CORE, 'mention'];
    refuse(['mention']);
    const result = await subscribePageApps('1', 'weak-token');
    expect(result).toMatchObject({ ok: false, accepted: current });
    for (const fields of asked()) expect(fields).toEqual(expect.arrayContaining(current));
  });

  it.each([
    ['a time-out', async () => Promise.reject(new Error('timeout'))],
    ['a busy Meta', async () => graphError('Please retry', 2, 500)],
    ['a rate limit', async () => graphError('Too many calls', 4)],
  ])('never tries a shorter list after %s', async (_name, answer) => {
    current = [...CORE, 'mention'];
    fetchMock.mockImplementation((_url: string, init: RequestInit) =>
      isRead(init) ? Promise.resolve(readAnswer()) : answer()
    );
    expect(await subscribePageApps('1', 'token')).toMatchObject({ ok: false, accepted: current });
    expect(changes()).toHaveLength(1);
  });

  it.each([
    ['cannot be read', async () => graphError('Please retry', 2, 500)],
    ['are not in the answer', async () => Response.json({ data: [{ id: 'app' }] })],
  ])('changes nothing when the current fields %s', async (_name, answer) => {
    fetchMock.mockImplementation(answer);
    expect(await subscribePageApps('1', 'token')).toMatchObject({ ok: false });
    expect(changes()).toHaveLength(0);
  });

  it('does not throw when Meta cannot be reached', async () => {
    fetchMock.mockRejectedValue(new Error('network'));
    expect(await subscribePageApps('1', 'page-token')).toMatchObject({
      ok: false,
      detail: 'network',
    });
  });
});

describe('the Pages and ad accounts of a scope', () => {
  const scope = { organizationId: 'org-a', customerIds: ['c1'] };

  it('saves what Meta took and refused, once per Page', async () => {
    refuse(['ratings'], () => 'ratings is not allowed');
    db.socialIntegration.findMany.mockResolvedValue([
      {
        id: 'fb',
        organizationId: 'org-a',
        providerIdentifier: 'facebook',
        internalId: '1',
        accessToken: 'x',
      },
      {
        id: 'ig',
        organizationId: 'org-a',
        providerIdentifier: 'instagram',
        internalId: '9',
        additionalSettings: { facebookPageId: '1' },
        accessToken: 'y',
      },
    ]);
    expect(await subscribeScopedMetaPages(scope)).toHaveLength(1);
    expect(db.socialIntegration.findMany.mock.calls[0]![0].where).toMatchObject({
      organizationId: 'org-a',
      customerId: { in: ['c1'] },
    });
    expect(db.socialSyncState.upsert).toHaveBeenCalledTimes(1);
    const { create } = db.socialSyncState.upsert.mock.calls[0]![0];
    expect(create).toMatchObject({ integrationId: 'fb', kind: 'webhooks', lastError: null });
    expect(JSON.parse(create.cursor).refused).toEqual(['ratings']);
    expect(create.cursor).not.toContain('plain-x');
  });

  it('reports no error for a Page that keeps its messages, comments and leads', async () => {
    current = CORE;
    fetchMock.mockImplementation(async (_url: string, init: RequestInit) =>
      isRead(init) ? readAnswer() : graphError('Please retry', 2, 500)
    );
    db.socialIntegration.findMany.mockResolvedValue([
      { id: 'fb', providerIdentifier: 'facebook', internalId: '1', accessToken: 'x' },
    ]);
    expect(await subscribeScopedMetaPages(scope)).toMatchObject([{ ok: false }]);
    expect(db.socialSyncState.upsert.mock.calls[0]![0].update).toMatchObject({ lastError: null });
  });

  it('subscribes the ad accounts with their own token', async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url.includes('act_2')
        ? graphError('Not an admin', 200, 403)
        : Response.json({ success: true })
    );
    db.adAccount.findMany.mockResolvedValue([
      { externalId: 'act_1', accessTokenEncrypted: 'a' },
      { externalId: 'act_2', accessTokenEncrypted: 'b' },
    ]);
    expect(await subscribeScopedAdAccounts(scope)).toEqual([
      { ok: true, target: 'ads:act_1' },
      { ok: false, target: 'ads:act_2', detail: 'Not an admin' },
    ]);
    expect(db.adAccount.findMany.mock.calls[0]![0].where).toMatchObject({
      organizationId: 'org-a',
      customerId: { in: ['c1'] },
    });
    expect(fetchMock.mock.calls[0]![1].headers.Authorization).toBe('Bearer plain-a');
  });

  it('answers with a result when one account fails', async () => {
    fetchMock.mockRejectedValue(new Error('network'));
    expect(await subscribeAdAccountApps('act_1', 't')).toMatchObject({ ok: false });
  });
});

describe('subscribing the app', () => {
  it('sets the three objects to this server’s own address', async () => {
    fetchMock.mockImplementation(async (url: string) =>
      Response.json(
        String(url).includes('oauth') ? { access_token: 'app-token' } : { success: true }
      )
    );
    const results = await subscribeAppPageAndInstagramWebhooks();
    expect(results.map(({ target, ok }) => [target, ok])).toEqual([
      ['app:page', true],
      ['app:instagram', true],
      ['app:ad_account', true],
    ]);
    const body = fetchMock.mock.calls.at(-1)![1].body as URLSearchParams;
    expect(body.get('callback_url')).toBe('https://app.example/api/webhooks/meta');
    expect(body.get('object')).toBe('ad_account');
  });

  it('keeps fields that were set by hand', async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (String(url).includes('oauth')) return Response.json({ access_token: 'app-token' });
      if (init?.method) return Response.json({ success: true });
      return Response.json({
        data: [
          { object: 'page', fields: [{ name: 'feed', version: 'v1' }, { name: 'conversations' }] },
          { object: 'user', fields: [{ name: 'email' }] },
        ],
      });
    });
    await subscribeAppPageAndInstagramWebhooks();
    const [page, instagram] = changes().map(([, init]) => init.body.get('fields').split(','));
    expect(page).toEqual(expect.arrayContaining([...CORE, 'conversations', 'mention']));
    expect(instagram).not.toContain('conversations');
    expect(page).not.toContain('email');
  });
});

it('never shows the token when a Page cannot be unsubscribed', async () => {
  fetchMock.mockImplementation(async () => graphError('Malformed access token my-token', 190));
  expect(await unsubscribePageApps('1', 'my-token')).toEqual({
    ok: false,
    target: 'page:1',
    detail: 'Malformed access token [token]',
  });
});

describe('a new connect', () => {
  const channel = { id: 'ig', organizationId: 'org-a' };

  it('uses the Facebook login of the Page when there is one', async () => {
    refuse([]);
    db.socialIntegration.findFirst.mockResolvedValue({
      id: 'fb',
      organizationId: 'org-a',
      accessToken: 'fb',
    });
    await trySubscribePageAfterConnect('1', 'ig-token', channel);
    expect(changes()).toHaveLength(1);
    expect(changes()[0]![1].body.get('access_token')).toBe('plain-fb');
  });

  it('never fails the connect', async () => {
    db.socialIntegration.findFirst.mockRejectedValue(new Error('db down'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(trySubscribePageAfterConnect('1', 't', channel)).resolves.toBeUndefined();
  });
});

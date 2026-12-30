import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => ({ META_GRAPH_VERSION: 'v26.0' }) }));
vi.mock('@/shared/lib/crypto', () => ({ decrypt: () => 'token' }));
vi.mock('@/shared/lib/prisma', async () => ({
  prisma: (await import('./whatsapp-call.fixture')).prismaFake,
}));
const readNumberFacts = vi.fn();
const readCallSettings = vi.fn();
const setCalling = vi.fn();
vi.mock('./whatsapp-call.graph', async (original) => ({
  ...(await original<typeof import('./whatsapp-call.graph')>()),
  readNumberFacts: (...args: unknown[]) => readNumberFacts(...args),
  readCallSettings: (...args: unknown[]) => readCallSettings(...args),
  setCalling: (...args: unknown[]) => setCalling(...args),
}));

import type { AccessContext } from '@/shared/server/access';
import { CALL_PURPOSE, dailyLimitOf } from '../../config/whatsapp-calls';
import { GraphApiError } from '../integrations/providers/meta/graph-client';
import { CLIENT, NUMBER, ORG, db, resetCalls } from './whatsapp-call.fixture';
import { saveCallSettingsSchema } from './whatsapp-call.schema';
import { whatsappCallSettingsService as settings } from './whatsapp-call-settings.service';

const owner = { organizationId: ORG, customerId: CLIENT };
const good = { platformType: 'CLOUD_API', onBusinessApp: false, dailyLimit: 'TIER_2K' };
const id = () => String(db.numbers[0].id);
const problems = async () =>
  (await settings.check(owner, id())).lines
    .filter(({ state }) => state === 'problem')
    .map(({ text }) => text)
    .join('\n');

beforeEach(() => {
  resetCalls();
  vi.clearAllMocks();
  readNumberFacts.mockResolvedValue(good);
  readCallSettings.mockResolvedValue({ status: 'ENABLED' });
});

describe('checking a number', () => {
  it('that can take calls', async () => {
    const check = await settings.check(owner, id());
    expect(check).toMatchObject({ ready: true, onAtMeta: true });
    expect(check.lines.map(({ text }) => text).join('\n')).toContain('can call at any time');
  });

  it('says what is missing', async () => {
    readNumberFacts.mockResolvedValue({ ...good, dailyLimit: 'TIER_250' });
    expect(await problems()).toContain('Daily limit: 250 people. Calls need 2,000.');
    readNumberFacts.mockResolvedValue({ ...good, onBusinessApp: true });
    expect(await problems()).toContain('WhatsApp Business app on a phone');
    readNumberFacts.mockResolvedValue({ ...good, platformType: 'ON_PREMISE' });
    expect(await problems()).toContain('does not run on Meta’s servers');
    readNumberFacts.mockResolvedValue(good);
    readCallSettings.mockResolvedValue({ status: 'DISABLED' });
    expect(await problems()).toContain('Calling is off at Meta');
    readCallSettings.mockResolvedValue({
      status: 'ENABLED',
      restrictions: {
        restrictions_list: [{ type: 'RESTRICTED_USER_INITIATED_CALLING', expiration: 1767225600 }],
      },
    });
    expect(await problems()).toBe(
      'Meta has limited calls: customers can’t call this number, until 2026-01-01.'
    );
  });

  it('warns when customers see a button that nobody answers', async () => {
    db.numbers[0].callsEnabled = false;
    expect(await problems()).toContain('nobody answers');
  });

  it('says whether Meta has ever sent a call event', async () => {
    const text = async () => (await settings.check(owner, id())).lines.at(-1)?.text;
    expect(await text()).toContain('No call event from Meta has reached this app yet');
    db.numbers[0].callsWebhookAt = new Date();
    expect(await text()).toBe('A call event from Meta has reached this app.');
  });

  it('is not ready, and says why, when Meta does not answer', async () => {
    readNumberFacts.mockRejectedValue(new GraphApiError('x', 400, 190));
    readCallSettings.mockRejectedValue(new Error('timeout'));
    const check = await settings.check(owner, id());
    expect(check).toMatchObject({ ready: false, onAtMeta: null });
    expect(check.lines[0].text).toContain('Connect the number again');
  });

  it('shows the hours that are set at Meta', async () => {
    readCallSettings.mockResolvedValue({
      status: 'ENABLED',
      call_hours: {
        status: 'ENABLED',
        timezone_id: 'Asia/Kolkata',
        weekly_operating_hours: [
          { day_of_week: 'TUESDAY', open_time: '0930', close_time: '1800' },
          { day_of_week: 'MONDAY', open_time: '0900', close_time: '1800' },
        ],
      },
    });
    const { lines } = await settings.check(owner, id());
    expect(lines.map(({ text }) => text).join()).toContain(
      'Mon 09:00 to 18:00, Tue 09:30 to 18:00 (Asia/Kolkata)'
    );
  });
});

describe('switching', () => {
  it('at Meta only after it is on here, and off at any time', async () => {
    db.numbers[0].callsEnabled = false;
    await expect(settings.switchAtMeta(owner, id(), true)).rejects.toMatchObject({ status: 422 });
    expect(setCalling).not.toHaveBeenCalled();
    await settings.switchAtMeta(owner, id(), false);
    expect(setCalling).toHaveBeenCalledWith(
      expect.objectContaining({ phoneNumberId: NUMBER }),
      false
    );
  });

  it('our own switch never tells Meta anything', async () => {
    await settings.save(owner, id(), { enabled: false });
    expect(await settings.list(owner)).toMatchObject([{ enabled: false, viaCrm: false }]);
    expect(setCalling).not.toHaveBeenCalled();
  });

  it('calls out and everything that keeps a call are off until an admin wants them', async () => {
    expect(await settings.list(owner)).toMatchObject([
      {
        settings: {
          outbound: false,
          record: false,
          transcribe: false,
          summarize: false,
          keepDays: 90,
        },
      },
    ]);
    // One switch leaves the others as they are.
    await settings.save(owner, id(), { record: true });
    await settings.save(owner, id(), { purpose: 'to help you', language: 'hi', keepDays: 30 });
    expect(await settings.list(owner)).toMatchObject([
      {
        enabled: true,
        settings: {
          outbound: false,
          record: true,
          transcribe: false,
          purpose: 'to help you',
          language: 'hi',
          keepDays: 30,
        },
      },
    ]);
  });

  it('why calls are kept follows the language, until an admin writes it', async () => {
    const purpose = async () => (await settings.list(owner))[0].settings.purpose;
    db.numbers[0].callsRecordPurpose = '';
    expect(await purpose()).toBe(CALL_PURPOSE.en);
    // Saving our own words as they are does not pin them to the language.
    await settings.save(owner, id(), { purpose: CALL_PURPOSE.en });
    await settings.save(owner, id(), { language: 'hi' });
    expect(await purpose()).toBe(CALL_PURPOSE.hi);
    await settings.save(owner, id(), { purpose: 'to help you' });
    await settings.save(owner, id(), { language: 'en' });
    expect(await purpose()).toBe('to help you');
  });

  it('takes only what Meta and we can use', () => {
    const numberId = id();
    const fits = (change: object) =>
      saveCallSettingsSchema.safeParse({ numberId, ...change }).success;
    expect(fits({ keepDays: 30, language: 'hi', purpose: 'to help you' })).toBe(true);
    for (const change of [
      { keepDays: 6 },
      { keepDays: 366 },
      { language: 'xx' },
      { purpose: ' x ' },
      { purpose: 'x'.repeat(251) },
      { record: 'yes' },
    ]) {
      expect(fits(change)).toBe(false);
    }
  });

  it('not for a number that is linked with PodoCRM, or another client’s', async () => {
    db.crmLinks.push({ phoneNumberId: NUMBER, organizationId: ORG });
    expect(await settings.list(owner)).toMatchObject([{ viaCrm: true }]);
    await expect(settings.save(owner, id(), { enabled: true })).rejects.toMatchObject({
      status: 422,
    });
    await expect(settings.check(owner, id())).rejects.toMatchObject({ status: 422 });
    const other = { ...owner, customerId: 'client-b' };
    await expect(settings.save(other, id(), { enabled: true })).rejects.toMatchObject({
      status: 404,
    });
  });
});

it('pages ask for calls only when one can ring for the person', async () => {
  const person = (clientIds: 'all' | string[], can = true) =>
    ({ organization: { id: ORG }, clientIds, can: () => can }) as unknown as AccessContext;
  expect(await settings.ringsFor(person('all'))).toBe(true);
  expect(await settings.ringsFor(person([CLIENT]))).toBe(true);
  expect(await settings.ringsFor(person([CLIENT], false))).toBe(false);
  expect(await settings.ringsFor(person(['client-b']))).toBe(false);
  db.numbers[0].callsEnabled = false;
  expect(await settings.ringsFor(person('all'))).toBe(false);
});

it('reads the limits of Meta', () => {
  expect(['TIER_250', 'TIER_1K', 'TIER_2K', 'TIER_100K'].map(dailyLimitOf)).toEqual([
    250, 1000, 2000, 100_000,
  ]);
  expect(dailyLimitOf('TIER_UNLIMITED')).toBe(Infinity);
  expect(dailyLimitOf('TIER_NOT_SET')).toBeNull();
  expect(dailyLimitOf(null)).toBeNull();
});

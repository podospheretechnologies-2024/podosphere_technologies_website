import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';

const access = vi.hoisted(() => ({
  role: 'MEMBER',
  clientIds: ['c1'],
  user: { id: 'u1' },
  organization: { id: 'o1' },
  can: (permission: string) => permission === 'view',
}));
const settings = vi.hoisted(() => ({
  isTextConfigured: vi.fn(),
  isClientOwnedTextConfigured: vi.fn(),
  resolveTextConfig: vi.fn(),
}));
const assertFeature = vi.hoisted(() => vi.fn());
const askAI = vi.hoisted(() => vi.fn());
const assertRateLimitOf = vi.hoisted(() => vi.fn());

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({ cookies: vi.fn(), headers: vi.fn() }));
vi.mock('@/shared/server/access', () => ({ getAccess: async () => access }));
vi.mock('@/shared/server/rate-limit', () => ({ assertRateLimitOf }));
vi.mock('../ai/ai-settings.service', () => ({ aiSettingsService: settings }));
vi.mock('../billing/plan.service', () => ({ planService: { assertFeature } }));
vi.mock('../ai/claude.client', () => ({
  askAI,
  costFromTokenSums: (_model: string, sum: { inputTokens: number }) => sum.inputTokens / 1_000_000,
}));

const { guideQuestionSchema, guideService } = await import('./guide.service');

const one: ClientScope = { organizationId: 'o1', customerIds: ['c1'] };
const all: ClientScope = { organizationId: 'o1', customerIds: 'all' };
const question = {
  question: 'post kaise schedule karu',
  path: '/dashboard/social/calendar?view=list',
  language: 'hi',
} as const;

beforeEach(() => {
  vi.clearAllMocks();
  settings.isTextConfigured.mockResolvedValue(true);
  settings.isClientOwnedTextConfigured.mockResolvedValue(true);
  assertFeature.mockReset().mockResolvedValue(undefined);
  settings.resolveTextConfig.mockResolvedValue({ model: 'some-model' });
  askAI.mockResolvedValue({ found: true, entryIds: ['schedule-post'], text: 'Calendar kholein.' });
});

describe('status', () => {
  it('says what a question costs when it can be asked', async () => {
    const status = await guideService.status(one);
    expect(status.aiReady).toBe(true);
    expect(status.askUsd).toBeGreaterThan(0);
    expect(status.clientKey).toBe(true);
  });

  it('is off without one client or without a key', async () => {
    const off = { aiReady: false, askUsd: 0, clientKey: false };
    expect(await guideService.status(all)).toEqual(off);
    settings.isTextConfigured.mockResolvedValueOnce(false);
    expect(await guideService.status(one)).toEqual(off);
    // The plan of the workspace has no AI.
    assertFeature.mockRejectedValue(new HttpError(402, 'ai is not included'));
    expect(await guideService.status(one)).toEqual(off);
    await expect(guideService.ask(one, question)).rejects.toMatchObject({ status: 402 });
    expect(askAI).not.toHaveBeenCalled();
  });
});

describe('ask', () => {
  it('asks once, small, without the brand kit, with only what the person may see', async () => {
    expect(await guideService.ask(one, question)).toEqual({
      found: true,
      text: 'Calendar kholein.',
      entryIds: ['schedule-post'],
    });
    expect(askAI).toHaveBeenCalledTimes(1);
    const [call] = askAI.mock.calls[0];
    expect(call).toMatchObject({ scope: one, feature: 'guide', effort: 'low', brandKit: 'omit' });
    expect(call.input).toContain('The person has this page open: Calendar');
    expect(call.input).not.toContain('page-ops');
    expect(call.input).not.toContain('page-meta-ads');
  });

  it('counts per person before it pays', async () => {
    assertRateLimitOf.mockRejectedValueOnce(new Error('too many'));
    await expect(guideService.ask(one, question)).rejects.toThrow('too many');
    expect(assertRateLimitOf.mock.calls[0][0]).toBe('guide-ask:u1');
    expect(askAI).not.toHaveBeenCalled();
  });

  it('says in words what is missing, and asks nothing', async () => {
    await expect(guideService.ask(all, question)).rejects.toThrow('Pick one client');
    settings.isTextConfigured.mockResolvedValue(false);
    await expect(guideService.ask(one, question)).rejects.toThrow('need an AI key');
    expect(askAI).not.toHaveBeenCalled();
  });
});

describe('guideQuestionSchema', () => {
  it('wants a real question in a known language', () => {
    expect(guideQuestionSchema.safeParse(question).success).toBe(true);
    expect(guideQuestionSchema.safeParse({ ...question, question: '  a ' }).success).toBe(false);
    expect(guideQuestionSchema.safeParse({ ...question, question: 'x'.repeat(301) }).success).toBe(
      false
    );
    expect(guideQuestionSchema.safeParse({ ...question, language: 'fr' }).success).toBe(false);
  });
});

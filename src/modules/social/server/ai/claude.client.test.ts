import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => ({ AI_DEFAULT_MONTHLY_BUDGET_USD: 50 }) }));
vi.mock('./brand-kit.service', () => ({ brandKitService: { get: vi.fn() } }));
vi.mock('./ai-settings.service', () => ({
  aiSettingsService: { resolveTextConfig: vi.fn().mockResolvedValue({ provider: 'anthropic' }) },
}));
vi.mock('./providers', () => ({ generateStructured: vi.fn() }));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    organization: {
      findUniqueOrThrow: vi.fn().mockResolvedValue({ aiMonthlyBudgetUsd: null }),
      findUnique: vi.fn().mockResolvedValue(null),
    },
    socialCustomer: { findFirst: vi.fn().mockResolvedValue(null) },
    socialAiUsage: { create: vi.fn(), groupBy: vi.fn().mockResolvedValue([]) },
  },
}));

import { prisma } from '@/shared/lib/prisma';
import type { ClientScope } from '@/shared/server/client-scope';
import { emptyBrandKit } from '../../config/brand-kit';
import { brandKitService } from './brand-kit.service';
import { askClaude } from './claude.client';
import { generateStructured } from './providers';

const SCOPE: ClientScope = { organizationId: 'org-a', customerIds: ['client-a'] };
const ASK = { scope: SCOPE, feature: 'test', schema: z.object({}), task: 'Task', input: 'Input' };

function system() {
  return vi.mocked(generateStructured).mock.calls[0]?.[1].system.join('\n') ?? '';
}

describe('brand kit in the system prompt', () => {
  beforeEach(() => {
    vi.mocked(generateStructured).mockReset().mockResolvedValue({
      model: 'claude-opus-5',
      usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
      outcome: { kind: 'ok', parsed: {} },
    });
    vi.mocked(brandKitService.get).mockReset();
  });

  it('gives every writer the objective and the audience groups', async () => {
    vi.mocked(brandKitService.get).mockResolvedValue({
      ...emptyBrandKit(),
      objective: 'More leads from cafes',
      target_segments: 'Cafe owners: small cafes.',
    });
    await askClaude(ASK);
    expect(system()).toContain('Main objective: More leads from cafes');
    expect(system()).toContain('Target audience groups: Cafe owners: small cafes.');
  });

  it("never shows research the agency's own kit", async () => {
    vi.mocked(brandKitService.get).mockResolvedValue({ ...emptyBrandKit(), brand_name: 'The agency' });
    await askClaude({ ...ASK, brandKit: 'omit' });
    expect(brandKitService.get).not.toHaveBeenCalled();
    expect(system()).not.toContain('The agency');
  });
});

describe('a video', () => {
  const video = { uri: 'https://example.com/files/1', mimeType: 'video/mp4', fps: 2 };
  const gemini = { provider: 'gemini' as const, apiKey: 'key', model: 'gemini-test' };

  beforeEach(() => vi.mocked(generateStructured).mockClear());

  it('goes to the Gemini key of this call, not to the provider of the client', async () => {
    await askClaude({ ...ASK, brandKit: 'omit', video, config: gemini });
    const [config, ask] = vi.mocked(generateStructured).mock.calls[0];
    expect(config).toBe(gemini);
    expect(ask.video).toBe(video);
  });

  it('is refused by every other provider, before anything is asked', async () => {
    await expect(askClaude({ ...ASK, brandKit: 'omit', video })).rejects.toMatchObject({
      status: 422,
    });
    expect(generateStructured).not.toHaveBeenCalled();
  });

  it('is not even mentioned in a call without one', async () => {
    await askClaude({ ...ASK, brandKit: 'omit' });
    expect(vi.mocked(generateStructured).mock.calls[0][1]).not.toHaveProperty('video');
  });
});

describe('an answer that cannot be used', () => {
  it('is written down with its cost, and says in words what was wrong', async () => {
    vi.mocked(prisma.socialAiUsage.create).mockClear();
    vi.mocked(generateStructured).mockResolvedValueOnce({
      model: 'claude-opus-5',
      usage: { inputTokens: 5, outputTokens: 16000, cacheReadTokens: 0, cacheWriteTokens: 0 },
      outcome: { kind: 'too-long' },
    });
    await expect(askClaude({ ...ASK, brandKit: 'omit' })).rejects.toThrow('too long');
    expect(vi.mocked(prisma.socialAiUsage.create).mock.calls[0][0].data).toMatchObject({
      outputTokens: 16000,
    });
  });
});

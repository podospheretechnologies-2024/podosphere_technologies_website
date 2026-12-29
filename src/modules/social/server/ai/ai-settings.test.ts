import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => ({ GEMINI_MODEL: 'gemini-test' }) }));
vi.mock('@/shared/lib/crypto', () => ({
  encrypt: (value: string) => `enc:${value}`,
  decrypt: (value: string) => value.slice(4),
}));
const { generate, table } = vi.hoisted(() => ({
  generate: vi.fn(),
  table: {
    findFirst: vi.fn(),
    findMany: vi.fn(),
    update: vi.fn(),
    create: vi.fn(),
    deleteMany: vi.fn(),
  },
}));
vi.mock('@/shared/lib/prisma', () => ({ prisma: { socialAiSettings: table } }));
vi.mock('../operator-credentials', () => ({ mayUseServerCredentials: async () => false }));
vi.mock('./providers', () => ({ generateStructured: generate }));

import { aiSettingsService } from './ai-settings.service';

const KEY = 'made-up-key-1234';
const scope = { organizationId: 'org-a', customerIds: ['client-a'] };
const row = {
  id: 'row-1',
  customerId: 'client-a',
  provider: 'gemini',
  model: null,
  apiKeyEncrypted: `enc:${KEY}`,
  customer: { name: 'Client A', deletedAt: null },
};

beforeEach(() => {
  vi.clearAllMocks();
  table.findFirst.mockResolvedValue(row);
  table.findMany.mockResolvedValue([row]);
  generate.mockResolvedValue({
    model: 'gemini-test',
    outcome: { kind: 'ok', parsed: { reply: 'Hello' } },
  });
});

describe('a stored AI key', () => {
  it('never leaves the server in full, whoever saved it', async () => {
    const answers = [
      await aiSettingsService.getDisplay(scope),
      await aiSettingsService.save(scope, { provider: 'gemini', model: 'gemini-test' }),
      await aiSettingsService.remove(scope),
      await aiSettingsService.getPortalDisplay(scope),
    ];
    for (const answer of answers) {
      expect(JSON.stringify(answer)).not.toContain(KEY);
      expect(answer.keyLast4).toBe('1234');
    }
  });

  it('is kept when only the model is saved', async () => {
    await aiSettingsService.save(scope, { provider: 'gemini', model: 'other' });
    expect(table.update.mock.calls[0][0].data.apiKeyEncrypted).toBe(`enc:${KEY}`);
  });

  it('is not kept for another provider', async () => {
    await expect(aiSettingsService.save(scope, { provider: 'openai' })).rejects.toMatchObject({
      status: 400,
    });
    expect(table.update).not.toHaveBeenCalled();
  });

  it('can be tested without typing it again, but only at its own provider', async () => {
    await expect(aiSettingsService.test(scope, { provider: 'gemini' })).resolves.toMatchObject({
      ok: true,
    });
    expect(generate.mock.calls[0][0]).toMatchObject({ provider: 'gemini', apiKey: KEY });

    generate.mockClear();
    await expect(aiSettingsService.test(scope, { provider: 'openai' })).resolves.toMatchObject({
      ok: false,
    });
    expect(generate).not.toHaveBeenCalled();
  });
});

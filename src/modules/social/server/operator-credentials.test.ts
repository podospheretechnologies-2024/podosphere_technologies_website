import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const env: Record<string, string> = {};
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => env }));
vi.mock('@/shared/lib/crypto', () => ({ encrypt: (v: string) => v, decrypt: (v: string) => v }));
vi.mock('@/shared/lib/redis', () => ({ redis: {} }));
const graphGetAll = vi.fn();
vi.mock('./integrations/providers/meta/graph-client', async (original) => ({
  ...(await original<typeof import('./integrations/providers/meta/graph-client')>()),
  graphGet: (...args: unknown[]) => graphGetAll(...args),
  graphGetAll: (...args: unknown[]) => graphGetAll(...args),
}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    user: { findFirst: vi.fn() },
    socialAiSettings: { findMany: vi.fn() },
    adAccount: { upsert: vi.fn(), updateMany: vi.fn(), findMany: vi.fn(), count: vi.fn() },
  },
}));

import { prisma } from '@/shared/lib/prisma';
import { adsService } from './ads/ads.service';
import { aiSettingsService } from './ai/ai-settings.service';
import { mayUseServerCredentials } from './operator-credentials';

type Mocked = Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const db = prisma as unknown as Mocked;
const OPERATOR = 'org-operator';
const OTHER = 'org-other';
const client = (organizationId: string) => ({ organizationId, customerIds: ['client-1'] });

/** Platform admins live in `orgId`; null = there is none. */
function platformAdminIn(orgId: string | null) {
  db.user.findFirst.mockImplementation(async ({ where }: { where: { organizationId?: string } }) =>
    orgId && (!where.organizationId || where.organizationId === orgId) ? { id: 'admin' } : null
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  for (const key of Object.keys(env)) delete env[key];
  platformAdminIn(OPERATOR);
  db.socialAiSettings.findMany.mockResolvedValue([]);
  db.adAccount.count.mockResolvedValue(0);
  db.adAccount.findMany.mockResolvedValue([]);
  graphGetAll.mockResolvedValue({ data: [{ id: 'act_1', name: 'One' }] });
});

describe('who may use the server keys', () => {
  it('is the workspace of a platform admin', async () => {
    await expect(mayUseServerCredentials(OPERATOR)).resolves.toBe(true);
    await expect(mayUseServerCredentials(OTHER)).resolves.toBe(false);
  });

  it('is everyone, with one warning, while there is no platform admin at all', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    platformAdminIn(null);
    await expect(mayUseServerCredentials(OPERATOR)).resolves.toBe(true);
    await expect(mayUseServerCredentials(OTHER)).resolves.toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});

describe('ad account sync with the server token', () => {
  beforeEach(() => {
    env.META_SYSTEM_USER_TOKEN = 'server-token';
  });

  it('works for the operator', async () => {
    await adsService.syncAccounts(OPERATOR);
    expect(db.adAccount.upsert).toHaveBeenCalledTimes(1);
    await expect(adsService.isConfiguredForOrg(OPERATOR)).resolves.toBe(true);
  });

  it('asks any other workspace to connect its own account', async () => {
    await expect(adsService.syncAccounts(OTHER)).rejects.toMatchObject({
      status: 403,
      message: expect.stringContaining('Connect your own Meta ad account'),
    });
    expect(graphGetAll).not.toHaveBeenCalled();
    expect(db.adAccount.upsert).not.toHaveBeenCalled();
    expect(db.adAccount.updateMany).not.toHaveBeenCalled();
    await expect(adsService.isConfiguredForOrg(OTHER)).resolves.toBe(false);
  });
});

describe('AI with the server key', () => {
  beforeEach(() => {
    env.ANTHROPIC_API_KEY = 'server-claude';
    env.ANTHROPIC_MODEL = 'claude-test';
    env.OPENAI_API_KEY = 'server-openai';
  });

  it('works for the operator’s clients without a key', async () => {
    await expect(aiSettingsService.resolveTextConfig(client(OPERATOR))).resolves.toMatchObject({
      apiKey: 'server-claude',
    });
    await expect(aiSettingsService.resolveImageConfig(client(OPERATOR))).resolves.toMatchObject({
      apiKey: 'server-openai',
    });
  });

  it('asks any other workspace for its own key', async () => {
    await expect(aiSettingsService.isTextConfigured(client(OTHER))).resolves.toBe(false);
    await expect(aiSettingsService.resolveTextConfig(client(OTHER))).rejects.toThrow(
      /needs its own AI key/
    );
    await expect(aiSettingsService.resolveImageConfig(client(OTHER))).rejects.toThrow(
      /your own OpenAI or Gemini key/
    );
  });

  it('uses a client’s own key in any workspace, but not the server key for images', async () => {
    db.socialAiSettings.findMany.mockResolvedValue([
      { customerId: 'client-1', provider: 'anthropic', model: null, apiKeyEncrypted: 'own-key' },
    ]);
    await expect(aiSettingsService.resolveTextConfig(client(OTHER))).resolves.toMatchObject({
      apiKey: 'own-key',
    });
    await expect(aiSettingsService.resolveImageConfig(client(OTHER))).rejects.toMatchObject({
      status: 503,
    });
  });
});

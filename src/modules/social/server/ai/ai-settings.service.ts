import 'server-only';
import { z } from 'zod';
import { getServerEnv } from '@/shared/lib/env';
import { decrypt, encrypt } from '@/shared/lib/crypto';
import { prisma } from '@/shared/lib/prisma';
import { HttpError } from '@/shared/server/http-error';
import { singleAssignedCustomerId, type ClientScope } from '@/shared/server/client-scope';
import { AI_PROVIDERS, isAiProvider, type AiProvider } from '../../config/ai';
import type { AiConfiguredClientKey, AiProviderDisplay, AiSettingsSource } from '../../types/ai';
import { mayUseServerCredentials } from '../operator-credentials';
import { generateStructured, type ResolvedAiConfig } from './providers';

const OWN_KEY_NEEDED =
  'This workspace needs its own AI key. Pick a client and add the key on the AI assistant page.';

/** Client portal: only a key saved for that client answers there, whoever saved it. */
export const PORTAL_AI_KEY_NEEDED =
  'The assistant has no AI key for your brand yet. Ask your team to switch it on, or add a key.';

/** Shape accepted by the save route. `apiKey` omitted = keep the stored key (edit model only). */
export const aiSettingsInputSchema = z.object({
  provider: z.enum(AI_PROVIDERS),
  model: z.string().trim().max(64).optional(),
  apiKey: z.string().trim().min(1).max(500).optional(),
});
export type AiSettingsInput = z.infer<typeof aiSettingsInputSchema>;

type SettingsRow = {
  provider: string;
  model: string | null;
  apiKeyEncrypted: string | null;
};

function defaultModel(provider: AiProvider): string {
  const env = getServerEnv();
  switch (provider) {
    case 'anthropic':
      return env.ANTHROPIC_MODEL;
    case 'openai':
      return env.OPENAI_MODEL;
    case 'gemini':
      return env.GEMINI_MODEL;
  }
}

/** Single selected client → its id; 'All clients' → null (read-only: env / leftover workspace row). */
function levelCustomerId(scope: ClientScope): string | null {
  if (scope.customerIds === 'all') return null;
  const single = singleAssignedCustomerId(scope);
  if (single) return single;
  throw new HttpError(400, 'Pick a single client to set the AI provider.');
}

/** UI keys are per client only. The .env key is the all-clients fallback. */
function requireClientId(scope: ClientScope): string {
  const customerId = levelCustomerId(scope);
  if (!customerId) {
    throw new HttpError(
      400,
      'Pick a client to set their AI provider. The server env key is used for every client that does not have its own.'
    );
  }
  return customerId;
}

function activeConfig(row: SettingsRow | undefined | null): ResolvedAiConfig | null {
  if (!row || !row.apiKeyEncrypted || !isAiProvider(row.provider)) return null;
  return {
    provider: row.provider,
    apiKey: decrypt(row.apiKeyEncrypted),
    model: row.model?.trim() || defaultModel(row.provider),
  };
}

/**
 * Server-wide fallback for clients without their own key, in the operator's own workspace only
 * (see operator-credentials.ts): Claude first, then OpenAI, then
 * Gemini. A single GEMINI_API_KEY (or OPENAI_API_KEY) in .env is enough to turn text + image AI on.
 */
function envTextConfig(): ResolvedAiConfig | null {
  const env = getServerEnv();
  if (env.ANTHROPIC_API_KEY) {
    return { provider: 'anthropic', apiKey: env.ANTHROPIC_API_KEY, model: env.ANTHROPIC_MODEL };
  }
  if (env.OPENAI_API_KEY) {
    return { provider: 'openai', apiKey: env.OPENAI_API_KEY, model: env.OPENAI_MODEL };
  }
  if (env.GEMINI_API_KEY) {
    return { provider: 'gemini', apiKey: env.GEMINI_API_KEY, model: env.GEMINI_MODEL };
  }
  return null;
}

/** This client's own SocialAiSettings row only — never workspace or .env. */
async function resolveClientOwned(
  scope: ClientScope
): Promise<{ config: ResolvedAiConfig; source: 'client' } | null> {
  const organizationId = scope.organizationId;
  const customerId = levelCustomerId(scope);
  if (!customerId) return null;

  const row = await prisma.socialAiSettings.findFirst({
    where: { organizationId, customerId },
    select: { provider: true, model: true, apiKeyEncrypted: true },
  });
  const config = activeConfig(row);
  return config ? { config, source: 'client' } : null;
}

async function resolveWithSource(
  scope: ClientScope,
  options?: { clientOwnedOnly?: boolean }
): Promise<{ config: ResolvedAiConfig; source: AiSettingsSource } | null> {
  if (options?.clientOwnedOnly) {
    return resolveClientOwned(scope);
  }

  const organizationId = scope.organizationId;
  const customerId = levelCustomerId(scope);

  const rows = await prisma.socialAiSettings.findMany({
    where: customerId
      ? { organizationId, OR: [{ customerId }, { customerId: null }] }
      : { organizationId, customerId: null },
    select: { customerId: true, provider: true, model: true, apiKeyEncrypted: true },
  });

  if (customerId) {
    const clientConfig = activeConfig(rows.find((row) => row.customerId === customerId));
    if (clientConfig) return { config: clientConfig, source: 'client' };
  }
  const workspaceConfig = activeConfig(rows.find((row) => row.customerId === null));
  if (workspaceConfig) return { config: workspaceConfig, source: 'workspace' };

  const env = envTextConfig();
  if (!env || !(await mayUseServerCredentials(organizationId))) return null;
  return { config: env, source: 'env' };
}

export type PortalAiProviderDisplay = {
  configured: boolean;
  provider: AiProvider | null;
  model: string | null;
  keyLast4: string | null;
};

export const aiSettingsService = {
  /** Resolved text provider for a request. Throws 503 when nothing is configured anywhere. */
  async resolveTextConfig(
    scope: ClientScope,
    options?: { clientOwnedOnly?: boolean }
  ): Promise<ResolvedAiConfig> {
    const resolved = await resolveWithSource(scope, options);
    if (!resolved) {
      throw new HttpError(
        503,
        options?.clientOwnedOnly
          ? PORTAL_AI_KEY_NEEDED
          : envTextConfig()
            ? OWN_KEY_NEEDED
            : 'AI is not configured. An admin can set a provider + API key on the AI assistant page, or set ANTHROPIC_API_KEY.'
      );
    }
    return resolved.config;
  },

  /** True when text generation would work for this scope (used by status()). */
  async isTextConfigured(
    scope: ClientScope,
    options?: { clientOwnedOnly?: boolean }
  ): Promise<boolean> {
    return (await resolveWithSource(scope, options)) !== null;
  },

  /**
   * Portal: true only when a key is saved for this client.
   * Admin workspace + .env keys never count.
   */
  async isClientOwnedTextConfigured(scope: ClientScope): Promise<boolean> {
    return this.isTextConfigured(scope, { clientOwnedOnly: true });
  },

  /** Portal-safe provider card — no full key, no other clients, no env leakage. */
  async getPortalDisplay(scope: ClientScope): Promise<PortalAiProviderDisplay> {
    const organizationId = scope.organizationId;
    const customerId = requireClientId(scope);
    const row = await prisma.socialAiSettings.findFirst({
      where: { organizationId, customerId },
      select: { provider: true, model: true, apiKeyEncrypted: true },
    });
    const provider = row && isAiProvider(row.provider) ? row.provider : null;
    const apiKey = row?.apiKeyEncrypted ? decrypt(row.apiKeyEncrypted) : null;
    return {
      configured: Boolean(provider && apiKey),
      provider,
      model: row?.model ?? null,
      keyLast4: apiKey ? apiKey.slice(-4) : null,
    };
  },

  /**
   * Image provider for a request. Gemini when the resolved text provider is Gemini; otherwise
   * OpenAI (the configured OpenAI key when provider = openai, else env OPENAI_API_KEY). Throws 503
   * when no image path is available.
   */
  async resolveImageConfig(
    scope: ClientScope
  ): Promise<{ provider: 'openai' | 'gemini'; apiKey: string; model: string }> {
    const env = getServerEnv();
    const resolved = await resolveWithSource(scope);
    const text = resolved?.config;

    if (text?.provider === 'gemini') {
      return { provider: 'gemini', apiKey: text.apiKey, model: env.GEMINI_IMAGE_MODEL };
    }
    const mayUseEnv = !env.OPENAI_API_KEY || (await mayUseServerCredentials(scope.organizationId));
    const openaiKey =
      text?.provider === 'openai' ? text.apiKey : mayUseEnv ? env.OPENAI_API_KEY : undefined;
    if (openaiKey) {
      return { provider: 'openai', apiKey: openaiKey, model: env.OPENAI_IMAGE_MODEL };
    }
    throw new HttpError(
      503,
      !mayUseEnv
        ? 'Image generation needs your own OpenAI or Gemini key. Add it for this client on the AI assistant page.'
        : 'Image generation needs an OpenAI key (set OPENAI_API_KEY) or a Gemini provider for this client.'
    );
  },

  /**
   * Gemini key for AI voice and video, and whose it is (who pays): the client's own, then the
   * workspace's, then the server's. Null = none.
   */
  async resolveGeminiKey(
    scope: ClientScope
  ): Promise<{ apiKey: string; source: AiSettingsSource } | null> {
    const customerId = levelCustomerId(scope);
    const rows = await prisma.socialAiSettings.findMany({
      where: {
        organizationId: scope.organizationId,
        provider: 'gemini',
        apiKeyEncrypted: { not: null },
        OR: [...(customerId ? [{ customerId }] : []), { customerId: null }],
      },
      select: { customerId: true, provider: true, model: true, apiKeyEncrypted: true },
    });
    const own = customerId ? activeConfig(rows.find((row) => row.customerId === customerId)) : null;
    if (own) return { apiKey: own.apiKey, source: 'client' };
    const workspace = activeConfig(rows.find((row) => row.customerId === null));
    if (workspace) return { apiKey: workspace.apiKey, source: 'workspace' };
    const { GEMINI_API_KEY } = getServerEnv();
    if (!GEMINI_API_KEY || !(await mayUseServerCredentials(scope.organizationId))) return null;
    return { apiKey: GEMINI_API_KEY, source: 'env' };
  },

  async listConfiguredKeys(organizationId: string): Promise<AiConfiguredClientKey[]> {
    const rows = await prisma.socialAiSettings.findMany({
      where: {
        organizationId,
        customerId: { not: null },
        apiKeyEncrypted: { not: null },
      },
      select: {
        customerId: true,
        provider: true,
        model: true,
        apiKeyEncrypted: true,
        customer: { select: { name: true, deletedAt: true } },
      },
      orderBy: { updatedAt: 'desc' },
    });

    const out: AiConfiguredClientKey[] = [];
    for (const row of rows) {
      if (!row.customerId || !row.customer || row.customer.deletedAt) continue;
      if (!isAiProvider(row.provider)) continue;
      const key = row.apiKeyEncrypted ? decrypt(row.apiKeyEncrypted) : null;
      out.push({
        customerId: row.customerId,
        customerName: row.customer.name,
        provider: row.provider,
        model: row.model,
        keyLast4: key ? key.slice(-4) : null,
      });
    }
    return out;
  },

  /** Settings for the UI: stored config at this level + what actually runs. Never the key itself. */
  async getDisplay(scope: ClientScope): Promise<AiProviderDisplay> {
    const organizationId = scope.organizationId;
    const customerId = levelCustomerId(scope);
    const [row, resolved, configuredKeys] = await Promise.all([
      prisma.socialAiSettings.findFirst({
        where: { organizationId, customerId },
        select: { provider: true, model: true, apiKeyEncrypted: true },
      }),
      resolveWithSource(scope),
      this.listConfiguredKeys(organizationId),
    ]);

    const provider = row && isAiProvider(row.provider) ? row.provider : null;
    const apiKey = row?.apiKeyEncrypted ? decrypt(row.apiKeyEncrypted) : null;
    const keyLast4 = apiKey ? apiKey.slice(-4) : null;

    return {
      level: customerId ? 'client' : 'workspace',
      provider,
      model: row?.model ?? null,
      keyLast4,
      configuredKeys,
      effective: resolved
        ? {
            provider: resolved.config.provider,
            model: resolved.config.model,
            source: resolved.source,
          }
        : null,
    };
  },

  /** Upsert the config for one client. Overwrites the key only when a new one is supplied. */
  async save(scope: ClientScope, input: AiSettingsInput): Promise<AiProviderDisplay> {
    const organizationId = scope.organizationId;
    const customerId = requireClientId(scope);
    const model = input.model?.trim() || null;

    const existing = await prisma.socialAiSettings.findFirst({
      where: { organizationId, customerId },
      select: { id: true, provider: true, apiKeyEncrypted: true },
    });

    // A key works only at the provider it was made for.
    if (!input.apiKey && existing?.provider !== input.provider) {
      throw new HttpError(400, 'Enter an API key to turn on this provider.');
    }
    const apiKeyEncrypted = input.apiKey
      ? encrypt(input.apiKey)
      : (existing?.apiKeyEncrypted ?? null);

    if (existing) {
      await prisma.socialAiSettings.update({
        where: { id: existing.id },
        data: { provider: input.provider, model, apiKeyEncrypted },
      });
    } else {
      await prisma.socialAiSettings.create({
        data: { organizationId, customerId, provider: input.provider, model, apiKeyEncrypted },
      });
    }
    return this.getDisplay(scope);
  },

  /** Remove the client key so this client falls back to workspace / env. */
  async remove(scope: ClientScope, customerIdOverride?: string): Promise<AiProviderDisplay> {
    const organizationId = scope.organizationId;
    const customerId = customerIdOverride?.trim() || requireClientId(scope);
    await prisma.socialAiSettings.deleteMany({ where: { organizationId, customerId } });
    return this.getDisplay(scope);
  },

  /**
   * One tiny live call to verify a key/provider/model, without persisting anything. No `apiKey` =
   * the one saved for this client, and only at the provider it was saved for.
   */
  async test(
    scope: ClientScope,
    input: AiSettingsInput
  ): Promise<{ ok: true; reply: string; model: string } | { ok: false; error: string }> {
    const saved = input.apiKey ? null : (await resolveClientOwned(scope))?.config;
    const apiKey = input.apiKey ?? (saved?.provider === input.provider ? saved.apiKey : undefined);
    if (!apiKey) return { ok: false, error: 'Enter the API key you want to test first.' };
    const cfg: ResolvedAiConfig = {
      provider: input.provider,
      apiKey,
      model: input.model?.trim() || defaultModel(input.provider),
    };
    const schema = z.object({ reply: z.string() });
    try {
      const result = await generateStructured(cfg, {
        system: [
          'You are a connectivity check for an agency dashboard. Reply in one short friendly sentence.',
        ],
        task: 'Return JSON with a "reply" field — one short sentence confirming you are working.',
        input: 'Say hello and confirm the API key works.',
        effort: 'low',
        schema,
        schemaName: 'connectivity_test',
      });
      if (result.outcome.kind === 'ok') {
        const parsed = schema.parse(result.outcome.parsed);
        return { ok: true, reply: parsed.reply.trim(), model: result.model };
      }
      return {
        ok: false,
        error: 'The provider accepted the key but did not return a usable answer.',
      };
    } catch (error) {
      if (error instanceof HttpError) return { ok: false, error: error.message };
      return { ok: false, error: 'Could not reach the provider with that key.' };
    }
  },
};

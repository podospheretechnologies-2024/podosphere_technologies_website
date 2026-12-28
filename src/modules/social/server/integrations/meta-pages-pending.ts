import 'server-only';
import { z } from 'zod';
import { redis } from '@/shared/lib/redis';
import { ACCOUNT_PICKER_PROVIDERS } from '../../config/channel-traits';

const PENDING_TTL_SECONDS = 15 * 60;
const PENDING_PREFIX = 'social:meta-pages-pending:';

const pendingAccountSchema = z.object({
  internalId: z.string(),
  name: z.string(),
  username: z.string().nullable(),
  picture: z.string().nullable(),
  accessTokenEncrypted: z.string(),
  refreshTokenEncrypted: z.string().nullable(),
  tokenExpiration: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()).optional(),
  grantedScopes: z.array(z.string()).optional(),
});

const pendingSchema = z.object({
  organizationId: z.string(),
  providerIdentifier: z.string(),
  customerId: z.string().nullable().optional(),
  accounts: z.array(pendingAccountSchema),
});

export type MetaPagesPendingAccount = z.infer<typeof pendingAccountSchema>;
export type MetaPagesPending = z.infer<typeof pendingSchema>;

/** One list per provider, so Facebook Pages never show up in the LinkedIn picker. */
const keyOf = (owner: string, identifier: string) => `${PENDING_PREFIX}${identifier}:${owner}`;

function parse(raw: string | null, identifier: string): MetaPagesPending | null {
  if (!raw) return null;
  const parsed = pendingSchema.safeParse(JSON.parse(raw));
  return parsed.success && parsed.data.providerIdentifier === identifier ? parsed.data : null;
}

/**
 * Holds encrypted account tokens between OAuth and the pick-and-save step, for every provider whose
 * login can bring several accounts (Meta Pages, LinkedIn company pages). `owner` is the organization
 * for an agency connect, or `startedByClient(...)` for one from the client portal. Without an
 * `identifier` the first list that is waiting is meant.
 */
export const metaPagesPendingStore = {
  async save(owner: string, data: MetaPagesPending): Promise<void> {
    await redis.set(
      keyOf(owner, data.providerIdentifier),
      JSON.stringify(data),
      'EX',
      PENDING_TTL_SECONDS
    );
  },

  async get(owner: string, identifier?: string): Promise<MetaPagesPending | null> {
    for (const provider of identifier ? [identifier] : ACCOUNT_PICKER_PROVIDERS) {
      const pending = parse(await redis.get(keyOf(owner, provider)), provider);
      if (pending) return pending;
    }
    return null;
  },

  /** Works once: of two saves at the same time only one gets the list. */
  async consume(owner: string, identifier?: string): Promise<MetaPagesPending | null> {
    const provider = identifier ?? (await this.get(owner))?.providerIdentifier;
    return provider ? parse(await redis.getdel(keyOf(owner, provider)), provider) : null;
  },
};

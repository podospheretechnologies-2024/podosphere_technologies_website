import 'server-only';
import { z } from 'zod';

/** Portal user ids are MySQL INT ids; kept as strings so RockitCRM ids (uuid) fit later. */
const portalId = z
  .union([z.string(), z.number()])
  .transform((value) => String(value).trim())
  .pipe(z.string().min(1).max(64));

export const upsertLinkedClientSchema = z.object({
  portalClientId: portalId,
  name: z.string().trim().min(1).max(191),
  /** Optional: attach an existing Podo Social client instead of creating a new one. */
  socialCustomerId: z.uuid().optional(),
  /** Portal client_status (to_be_onboarded | onboarded | on_hold | lost). Stored nowhere yet; echoed back. */
  status: z.string().trim().max(32).optional(),
});

export type UpsertLinkedClientBody = z.infer<typeof upsertLinkedClientSchema>;

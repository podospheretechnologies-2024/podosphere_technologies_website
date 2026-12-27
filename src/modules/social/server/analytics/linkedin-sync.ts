import 'server-only';
import type { ProviderSync } from './provider-sync';

/**
 * Stub: reads and writes nothing. Once it saves daily numbers, also switch `linkedin-page` on in
 * config/channel-traits.ts so Insights lists the channel.
 */
export const syncLinkedIn: ProviderSync = async () => ({
  supported: false,
  reason: 'LinkedIn numbers are not supported yet',
});

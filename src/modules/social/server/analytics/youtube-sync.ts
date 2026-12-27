import 'server-only';
import type { ProviderSync } from './provider-sync';

/**
 * Stub: reads and writes nothing. Once it saves daily numbers, also switch `youtube` on in
 * config/channel-traits.ts so Insights lists the channel.
 */
export const syncYouTube: ProviderSync = async () => ({
  supported: false,
  reason: 'YouTube numbers are not supported yet',
});

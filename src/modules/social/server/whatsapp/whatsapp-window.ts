/** The later of two moments. */
export function latest(a: Date | null, b: Date | null): Date | null {
  return !a || (b && b > a) ? b : a;
}

/** Meta counts its 24 hours from their last message or from the last call, also one that we missed. */
export const windowStart = (chat: { lastInboundAt: Date | null; lastCallAt?: Date | null }) =>
  latest(chat.lastInboundAt, chat.lastCallAt ?? null);

/** How often a page asks for ringing calls. A person hangs up after 30 to 60 seconds. */
export const CALL_POLL_MS = 3_000;
export const CALL_POLL_HIDDEN_MS = 5_000;
/** Admins hear it too when the person of the chat does not take it in this time. */
export const CALL_ADMINS_AFTER_MS = 15_000;
/** No call rings longer. A start that reaches us later than this is over already. */
export const CALL_RINGS_MAX_MS = 90_000;
/** From pressing Answer to having a microphone; after that others may take the call. */
export const CALL_CONNECT_MAX_MS = 15_000;
/** The browser in a call says this often that it is still there. */
export const CALL_BEAT_MS = 5_000;
/** Without a word from the browser for this long, the call is ended. */
export const CALL_SILENT_MAX_MS = 45_000;

/** People a day that a number must be allowed to start chats with, before Meta lets it take calls. */
export const CALL_DAILY_LIMIT = 2_000;

/** Meta's limit names, such as TIER_250, TIER_2K and TIER_UNLIMITED. Null when it is not one. */
export function dailyLimitOf(tier: string | null | undefined): number | null {
  if (tier === 'TIER_UNLIMITED') return Infinity;
  const match = /^TIER_(\d+)(K?)$/.exec(tier ?? '');
  return match ? Number(match[1]) * (match[2] ? 1000 : 1) : null;
}

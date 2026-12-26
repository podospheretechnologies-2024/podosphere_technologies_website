// Which failed sends are worth another try, and when. Pure, so it can be tested alone.

const MINUTE_MS = 60 * 1000;
const FIRST_RETRY_MS = 10 * MINUTE_MS;
/** Nothing is retried for a lead older than this. */
export const LEAD_RETRY_MAX_AGE_MS = 24 * 60 * MINUTE_MS;

/**
 * Cloud API codes that turn a message away for now: rate limits and maintenance. Unknown
 * and server errors are left out, because the message may have gone out anyway.
 * https://developers.facebook.com/docs/whatsapp/cloud-api/support/error-codes
 */
const TEMPORARY_GRAPH_CODES = new Set([4, 80007, 130429, 131056, 131057, 133004]);

/** Connection never opened, so the message cannot have been sent. */
const NOT_CONNECTED_CODES = new Set([
  'EAI_AGAIN',
  'ENOTFOUND',
  'ECONNREFUSED',
  'UND_ERR_CONNECT_TIMEOUT',
]);

export function isTemporaryGraphFailure(status: number, code: number | undefined): boolean {
  return code === undefined ? status === 429 : TEMPORARY_GRAPH_CODES.has(code);
}

/** True for errors marked `temporary` (WhatsAppTemporaryError) and for failed connections. */
export function isTemporarySendError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if ((error as { temporary?: unknown }).temporary === true) return true;
  const cause = error.cause as { code?: unknown } | null | undefined;
  return typeof cause?.code === 'string' && NOT_CONNECTED_CODES.has(cause.code);
}

/**
 * Next try for a lead's failed welcome message. The wait doubles with the lead's age
 * (10 min, 20, 40, ...), so a lead gets about 8 tries before the 24 hours are over.
 */
export function nextWelcomeRetryAt(leadCreatedAt: Date, now: Date = new Date()): Date | null {
  const age = now.getTime() - leadCreatedAt.getTime();
  const next = now.getTime() + Math.max(FIRST_RETRY_MS, age);
  return next - leadCreatedAt.getTime() <= LEAD_RETRY_MAX_AGE_MS ? new Date(next) : null;
}

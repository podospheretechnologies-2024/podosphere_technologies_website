import { kindForStatus, type ProviderErrorClassification } from '../../core/social-provider.base';

interface GoogleErrorBody {
  error?: {
    message?: string;
    errors?: { reason?: string; message?: string }[];
    details?: { reason?: string }[];
  };
}

/** Google's short code for what went wrong, e.g. `quotaExceeded`, and its own words for it. */
export interface YouTubeError {
  reason: string | null;
  message: string | null;
}

/** Google puts links in some messages, e.g. around the word quota. */
function withoutHtml(text: string): string {
  return text
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function readYouTubeError(body: string): YouTubeError {
  try {
    const error = (JSON.parse(body) as GoogleErrorBody | null)?.error;
    return {
      reason: error?.errors?.[0]?.reason ?? error?.details?.[0]?.reason ?? null,
      message: error?.message ? withoutHtml(error.message) || null : null,
    };
  } catch {
    return { reason: null, message: null };
  }
}

/** The limit is shared by every channel, because Google counts per app and not per channel. */
const QUOTA_REASONS = new Set(['quotaExceeded', 'dailyLimitExceeded']);
/** Too many requests in a short time. Google turned the request away, so it can be sent again. */
const TOO_FAST_REASONS = new Set(['rateLimitExceeded', 'userRateLimitExceeded']);

const QUOTA_MESSAGE =
  'The YouTube limit of this app for today is used up. It starts again at midnight US Pacific time, so try again after that.';
const PERMISSION_MESSAGE =
  'YouTube did not get every permission. Connect the channel again and tick every box.';

const PLAIN_MESSAGES: Record<string, string> = {
  quotaExceeded: QUOTA_MESSAGE,
  dailyLimitExceeded: QUOTA_MESSAGE,
  uploadLimitExceeded:
    'This YouTube channel has uploaded as many videos as YouTube allows for now. Try again in 24 hours.',
  youtubeSignupRequired:
    'This Google account has no YouTube channel. Create the channel on YouTube, then connect it again.',
  forbidden:
    'YouTube does not allow this for the connected account. Check that it may upload to the channel, then connect it again.',
  insufficientPermissions: PERMISSION_MESSAGE,
  ACCESS_TOKEN_SCOPE_INSUFFICIENT: PERMISSION_MESSAGE,
  authError: 'YouTube no longer accepts the login of this channel. Connect it again.',
};

export function isYouTubeQuotaReason(reason: string | null): boolean {
  return reason !== null && QUOTA_REASONS.has(reason);
}

/** What to tell people, or null when Google gave neither a known reason nor a message. */
export function youtubeErrorMessage({ reason, message }: YouTubeError): string | null {
  if (reason && Object.hasOwn(PLAIN_MESSAGES, reason)) return PLAIN_MESSAGES[reason];
  return message ? `YouTube: ${message}` : null;
}

export function classifyYouTubeError(
  body: string,
  status: number
): ProviderErrorClassification | undefined {
  const error = readYouTubeError(body);
  const message = youtubeErrorMessage(error);
  if (!message) return undefined;
  const tooFast = error.reason !== null && TOO_FAST_REASONS.has(error.reason);
  return { kind: tooFast ? 'rate-limit' : kindForStatus(status), message };
}

import 'server-only';

export const PINTEREST_API_URL = 'https://api.pinterest.com/v5';

const MAX_DETAIL_LENGTH = 300;

const TRIAL_ACCESS_MESSAGE =
  'This app still has Trial access at Pinterest, so Pinterest does not let it do this yet. Ask for Standard access in the Pinterest developer portal, then try again.';

/** What went wrong, for people. Pinterest answers `{ code, message }`; undefined for anything else. */
export function pinterestErrorMessage(body: string): string | undefined {
  let message: unknown;
  try {
    message = (JSON.parse(body) as { message?: unknown } | null)?.message;
  } catch {
    return undefined;
  }
  if (typeof message !== 'string' || !message.trim()) return undefined;
  if (/\btrial access\b/i.test(message)) return TRIAL_ACCESS_MESSAGE;
  return `Pinterest: ${message.trim().slice(0, MAX_DETAIL_LENGTH)}`;
}

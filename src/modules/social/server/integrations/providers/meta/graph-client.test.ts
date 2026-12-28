import { describe, it, expect, vi } from 'vitest';
import { GraphApiError, graphGet, graphPost } from './graph-client';

/** The real payload behind the `(#10)` backfill failures in the prod worker logs. */
function pagesReadUserContentError(): GraphApiError {
  return new GraphApiError(
    "(#10) This endpoint requires the 'pages_read_user_content' permission or the 'Page Public Content Access' feature.",
    400,
    10,
    undefined,
    'OAuthException',
    'A9HfPhedZN1ZXQhVsJTwU3u'
  );
}

describe('GraphApiError classification', () => {
  it('treats an expired or revoked token as an auth error', () => {
    const error = new GraphApiError('Invalid OAuth access token', 400, 190);
    expect(error.isAuthError).toBe(true);
    expect(error.isPermissionError).toBe(false);
    expect(error.isRateLimitError).toBe(false);
  });

  it('treats throttle codes as retryable rate limits', () => {
    for (const code of [4, 17, 32, 613, 80000, 80001, 80002, 80014]) {
      expect(new GraphApiError('rate limited', 400, code).isRateLimitError).toBe(true);
    }
  });

  it('tells the limit of one account from the limit of the whole app', () => {
    const codes = [4, 613, 79999, 80000, 80014, 80015];
    expect(codes.filter((code) => new GraphApiError('', 400, code).isAccountLimitError)).toEqual([
      80000, 80014,
    ]);
  });

  it('treats an unapproved permission or feature as a permission error', () => {
    const error = pagesReadUserContentError();
    expect(error.isPermissionError).toBe(true);
    // Not an auth error: the token is valid, so the channel must not be marked refreshNeeded.
    expect(error.isAuthError).toBe(false);
    // Not retryable: App Review is the only fix, so BullMQ must not back off and retry.
    expect(error.isRateLimitError).toBe(false);
  });

  it('treats a plain permissions error (code 200) as a permission error', () => {
    expect(new GraphApiError('Permissions error', 403, 200).isPermissionError).toBe(true);
  });

  it('leaves an unknown code unclassified', () => {
    const error = new GraphApiError('Unsupported get request', 400, 100);
    expect(error.isAuthError).toBe(false);
    expect(error.isPermissionError).toBe(false);
    expect(error.isRateLimitError).toBe(false);
  });

  it('leaves an error without a code unclassified', () => {
    const error = new GraphApiError('Graph API request failed (500)', 500);
    expect(error.isPermissionError).toBe(false);
    expect(error.isRateLimitError).toBe(false);
  });
});

it("keeps Meta's explanation for people next to the technical message", async () => {
  const error = { message: 'Invalid parameter', code: 100, error_user_msg: 'The name is too long.' };
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ error }, { status: 400 }))
  );
  await expect(graphPost({ version: 'v1' }, '10', 't', {})).rejects.toMatchObject({
    message: 'Invalid parameter',
    userMessage: 'The name is too long.',
  });
  vi.unstubAllGlobals();
});

it('does not pause for high usage when the caller has a time limit', async () => {
  const { signal } = new AbortController();
  const fetchMock = vi.fn(async () =>
    Response.json({ id: '1' }, { headers: { 'x-app-usage': '{"call_count":95}' } })
  );
  vi.stubGlobal('fetch', fetchMock);
  const pause = vi.spyOn(globalThis, 'setTimeout');
  expect(await graphGet({ version: 'v1' }, '1', 'token', {}, signal)).toEqual({ id: '1' });
  expect(pause).not.toHaveBeenCalled();
  expect(fetchMock).toHaveBeenCalledWith(expect.any(URL), expect.objectContaining({ signal }));
  vi.unstubAllGlobals();
  pause.mockRestore();
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const { SocialProviderBase, kindForStatus } = await import('./social-provider.base');
const { BadBodyError, RefreshTokenError, TransientProviderError, UnconfirmedPublishError } =
  await import('./provider.errors');

class TestProvider extends SocialProviderBase {
  readonly identifier = 'test';
  readonly name = 'Test';
  readonly scopes = [];
  readonly requiredEnv = [];

  maxLength() {
    return 100;
  }
  async generateAuthUrl() {
    return { url: '', state: '', codeVerifier: '' };
  }
  async authenticate() {
    return [];
  }
  async refreshToken(): Promise<never> {
    throw new Error('not used');
  }
  async post(): Promise<never> {
    throw new Error('not used');
  }
  async comment(): Promise<never> {
    throw new Error('not used');
  }

  send(commit: boolean) {
    return this.fetch('https://platform.test/posts', { action: 'publish post', commit });
  }
}

const fetchMock = vi.fn();

function respond(status: number, body = '') {
  return () => Promise.resolve(new Response(body, { status }));
}

function networkError(code: string) {
  return () => Promise.reject(new TypeError('fetch failed', { cause: { code } }));
}

// Skips the waits between attempts.
async function outcome(commit: boolean): Promise<unknown> {
  const result = new TestProvider().send(commit).then(
    (response) => response.status,
    (error: unknown) => error
  );
  let done = false;
  void result.then(() => {
    done = true;
  });
  while (!done) await vi.advanceTimersByTimeAsync(5000);
  return result;
}

beforeEach(() => {
  vi.useFakeTimers();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('kindForStatus', () => {
  it('separates a refused request from one that may have been handled', () => {
    expect(kindForStatus(429)).toBe('rate-limit');
    expect(kindForStatus(503)).toBe('retry');
    expect(kindForStatus(401)).toBe('refresh-token');
    expect(kindForStatus(400)).toBe('bad-body');
  });
});

describe('ordinary requests', () => {
  it('retry a server error and end as a temporary error, never as a dead channel', async () => {
    fetchMock.mockImplementation(respond(503));
    const error = await outcome(false);
    expect(error).toBeInstanceOf(TransientProviderError);
    expect(error).not.toBeInstanceOf(RefreshTokenError);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('recover when a retry works', async () => {
    fetchMock.mockImplementationOnce(respond(500)).mockImplementationOnce(respond(200, '{}'));
    expect(await outcome(false)).toBe(200);
  });

  it('treat a network error as temporary', async () => {
    fetchMock.mockImplementation(networkError('ECONNRESET'));
    expect(await outcome(false)).toBeInstanceOf(TransientProviderError);
  });

  it('report a rejected request at once', async () => {
    fetchMock.mockImplementation(respond(400));
    expect(await outcome(false)).toBeInstanceOf(BadBodyError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('the request that makes a post visible', () => {
  it('is never sent again after a server error', async () => {
    fetchMock.mockImplementation(respond(500));
    expect(await outcome(true)).toBeInstanceOf(UnconfirmedPublishError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('is not sent again when the connection broke after sending', async () => {
    fetchMock.mockImplementation(networkError('ECONNRESET'));
    expect(await outcome(true)).toBeInstanceOf(UnconfirmedPublishError);
  });

  it('can be tried later when it never left the server', async () => {
    fetchMock.mockImplementation(networkError('ENOTFOUND'));
    expect(await outcome(true)).toBeInstanceOf(TransientProviderError);
  });

  it('is retried when the platform turned it away for the rate limit', async () => {
    fetchMock.mockImplementationOnce(respond(429)).mockImplementationOnce(respond(201, '{}'));
    expect(await outcome(true)).toBe(201);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

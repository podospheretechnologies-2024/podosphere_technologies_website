import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  approvedText,
  approveMany,
  approvePost,
  decisionError,
  isChanged,
  isGone,
} from './portal-content.client';

type Answer = { status?: number; body: unknown };

function server(
  answer: (
    url: string,
    body: { posts?: { group: string; version: string }[]; version?: string }
  ) => Answer
) {
  const calls: string[] = [];
  let running = 0;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    calls.push(url);
    expect(running).toBe(0);
    running += 1;
    await Promise.resolve();
    running -= 1;
    const { status = 200, body } = answer(url, JSON.parse(init.body as string));
    return Response.json(body, { status });
  });
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

const shown = (...groups: string[]) => groups.map((group) => ({ group, version: `v-${group}` }));

describe('approvePost', () => {
  it('sends the version on screen and passes on that it was changed', async () => {
    server((_, body) =>
      body.version === 'v-a'
        ? { status: 412, body: { error: 'This post was changed, please look again' } }
        : { status: 500, body: { error: 'no version' } }
    );
    const error = await approvePost({ group: 'a', version: 'v-a' }).catch((caught) => caught);
    expect(isChanged(error)).toBe(true);
    expect(decisionError(error)).toBe('This post was changed, please look again');
  });
});

describe('an answer to a post that no longer waits', () => {
  it('is told in the words of the server, and there is nothing left to press', async () => {
    const words = 'The team is changing this post.';
    server((_, body) => ({ status: body.version === 'v-a' ? 409 : 403, body: { error: words } }));
    const refusal = (group: string) =>
      approvePost({ group, version: `v-${group}` }).catch((caught) => caught);
    expect(isGone(await refusal('a'))).toBe(true);
    expect(decisionError(await refusal('a'))).toBe(words);
    expect(isGone(await refusal('b'))).toBe(false);
  });
});

describe('approveMany', () => {
  it('sends at most 30 posts at a time', async () => {
    const posts = shown(...Array.from({ length: 31 }, (_, index) => `g${index}`));
    const calls = server((_, body) => ({
      body: {
        results: body.posts!.map(({ group, version }) => ({ group, ok: version === `v-${group}` })),
      },
    }));
    expect(await approveMany(posts)).toEqual(posts.map(({ group }) => ({ group, ok: true })));
    expect(calls).toEqual(['/api/approver/posts/approve-many', '/api/approver/posts/approve-many']);
  });

  it('approves one by one, in order, on a server without the route', async () => {
    const calls = server((url) => {
      if (url.endsWith('approve-many')) return { status: 400, body: { error: 'Invalid' } };
      if (url.endsWith('b')) return { status: 409, body: { error: 'decided' } };
      return { body: { approvalStep: 'APPROVED', movedTo: '3 Jan 2027, 10:30 am' } };
    });
    const results = await approveMany(shown('a', 'b', 'c'));
    expect(results.map(({ group, ok }) => [group, ok])).toEqual([
      ['a', true],
      ['b', false],
      ['c', true],
    ]);
    expect(calls.slice(1).map((url) => url.split('/').at(-1))).toEqual(['a', 'b', 'c']);
  });

  it('does not try again one by one when the server broke halfway', async () => {
    const calls = server(() => ({ status: 500, body: { error: 'Server error' } }));
    expect(await approveMany(shown('a', 'b'))).toEqual([
      { group: 'a', ok: false, error: 'Server error' },
      { group: 'b', ok: false, error: 'Server error' },
    ]);
    expect(calls).toHaveLength(1);
  });
});

describe('approvedText', () => {
  const at = { now: '2027-01-02T06:00:00Z', timeZone: 'Asia/Kolkata' };
  const future = { date: '2027-01-03T05:00:00.000Z' };
  const past = { date: '2027-01-01T05:00:00.000Z' };

  it('says when the post goes out, and the new time when it moved', () => {
    expect(approvedText(future, { publishDate: '2027-01-03T05:00:00Z' }, at)).toBe(
      'Approved. Will go out on Sun 3 Jan, 10:30 am.'
    );
    expect(approvedText(past, { publishDate: '2027-01-04T05:00:00Z' }, at)).toContain(
      'will go out on Mon 4 Jan, 10:30 am'
    );
    expect(approvedText(past, { movedTo: '4 Jan 2027, 10:30 am' }, at)).toContain('4 Jan 2027');
    expect(approvedText(past, {}, at)).toBe('Approved. It goes out in a few minutes.');
  });
});

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => ({ APP_URL: 'https://app.test' }) }));
const { db, create } = vi.hoisted(() => ({ db: {} as FakeDb, create: vi.fn() }));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: Object.assign(db, { $transaction: (steps: unknown) => transactionOf(db)(steps) }),
}));
vi.mock('../posts/post.service', () => ({ postService: { create } }));

import { draftFromDeliverable } from './creator-draft.service';
import { A, B, gcOf, resetDb, rowsOf, transactionOf, type FakeDb } from './creators.fixture';

const add = rowsOf(db);
const gc = gcOf(A);
const allowed = { reuseAllowed: true, reuseScope: 'Own Instagram, no ads', reuseProof: 'Mail' };
const until = (day: string) => ({ ...allowed, reuseUntil: new Date(day) });
const channel = (id: string, providerIdentifier: string, extra: object = {}) =>
  db.socialIntegration!.rows.push({
    ...{ ...A, id, name: `Asha ${id}`, providerIdentifier },
    ...{ deletedAt: null, disabled: false, inBetweenSteps: false },
    ...extra,
  });
const setUp = (extra: object) => {
  add.media('m1');
  add.creator('priya');
  add.collab('w1', 'priya');
  add.deliverable('d1', 'w1', { mediaId: 'm1', ...extra });
  channel('fb', 'facebook');
  channel('ig', 'instagram');
};

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-28T06:00:00Z') });
  resetDb(db);
  create.mockReset().mockImplementation(async () => {
    db.socialPost!.rows.push({ ...A, group: 'g1', deletedAt: null });
    return { group: 'g1', approvalStep: null };
  });
});
afterEach(() => vi.useRealTimers());

it('makes an ordinary draft for Instagram, never more', async () => {
  setUp(until('2027-01-31'));
  expect(await draftFromDeliverable(gc, 'd1')).toEqual({ group: 'g1', channel: 'Asha ig' });
  expect(create.mock.calls).toEqual([
    [
      gc.scope,
      {
        type: 'draft',
        date: '2026-12-29T05:30:00.000Z',
        tagIds: [],
        posts: [
          {
            integrationId: 'ig',
            values: [{ content: 'By @priya.makes', mediaIds: ['m1'], delay: 0 }],
          },
        ],
      },
    ],
  ]);
  // The terms are there for whoever finishes it.
  expect(db.socialPost!.rows[0]!.description).toMatch(
    /Own Instagram, no ads\.\nThe permission ends: do not post it after 2027-01-31\./
  );
});

it('still works on the last day, and is dated before the permission ends', async () => {
  setUp(until('2026-12-28'));
  await draftFromDeliverable(gc, 'd1');
  expect(create.mock.calls[0]![1].date).toBe('2026-12-28T07:00:00.000Z');
});

it.each([
  ['no permission', {}, /Write down first/],
  ['a permission that ended', until('2026-12-27'), /permission to use this file has ended/],
  ['no file', { ...allowed, mediaId: null }, /Add the file/],
  ['a file that was deleted', { ...allowed, mediaId: 'gone' }, /no longer in the media library/],
])('makes nothing with %s', async (_what, extra, message) => {
  setUp(extra);
  await expect(draftFromDeliverable(gc, 'd1')).rejects.toMatchObject({
    status: 400,
    message: expect.stringMatching(message),
  });
  expect(create).not.toHaveBeenCalled();
});

it('makes nothing from the work of another client, or without a channel', async () => {
  setUp(allowed);
  await expect(draftFromDeliverable(gcOf(B), 'd1')).rejects.toMatchObject({ status: 404 });
  db.socialIntegration!.rows.length = 0;
  channel('theirs', 'instagram', B);
  await expect(draftFromDeliverable(gc, 'd1')).rejects.toThrow(/Connect a channel/);
  expect(create).not.toHaveBeenCalled();
});

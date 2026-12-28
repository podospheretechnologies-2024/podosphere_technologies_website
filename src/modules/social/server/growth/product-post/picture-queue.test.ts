import { expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { queuePicture } from './picture-queue';

/** A picture that takes until `finish` is called. */
function slow() {
  let finish = () => {};
  const done = new Promise<void>((resolve) => {
    finish = resolve;
  });
  return { draw: vi.fn(() => done), finish };
}

it('draws one at a time, and saves before previews', async () => {
  const first = slow();
  const order: string[] = [];
  const add = (name: string, isPreview: boolean) =>
    queuePicture(async () => void order.push(name), { isPreview });
  const all = [queuePicture(first.draw, { isPreview: true })];
  all.push(add('preview 1', true), add('save 1', false), add('preview 2', true));
  all.push(add('save 2', false));
  await Promise.resolve();
  expect(order).toEqual([]);
  first.finish();
  await Promise.all(all);
  expect(order).toEqual(['save 1', 'save 2', 'preview 1', 'preview 2']);
});

it('never draws a preview that was cancelled while it waited', async () => {
  const first = slow();
  const running = queuePicture(first.draw);
  const abort = new AbortController();
  const draw = vi.fn(async () => 'picture');
  const waiting = queuePicture(draw, { isPreview: true, signal: abort.signal });
  abort.abort();
  await expect(waiting).rejects.toMatchObject({ status: 499 });
  first.finish();
  await running;
  const late = queuePicture(draw, { isPreview: true, signal: abort.signal });
  await expect(late).rejects.toMatchObject({ status: 499 });
  expect(draw).not.toHaveBeenCalled();
});

it('goes on after a picture that failed', async () => {
  const [bad, good] = await Promise.allSettled([
    queuePicture(() => Promise.reject(new Error('no picture'))),
    queuePicture(async () => 'picture'),
  ]);
  expect(bad.status).toBe('rejected');
  expect(good).toEqual({ status: 'fulfilled', value: 'picture' });
});

import { expect, it } from 'vitest';
import { isOwn } from './own-only';

it('someone with the limit sees their own, and what nobody has only where that is on', () => {
  const limit = { userId: 'me', seeUnassigned: false };
  expect([isOwn(limit, 'me'), isOwn(limit, 'other'), isOwn(limit, null)]).toEqual([
    true,
    false,
    false,
  ]);
  expect(isOwn({ ...limit, seeUnassigned: true }, null)).toBe(true);
  expect([isOwn(undefined, 'other'), isOwn(undefined, null)]).toEqual([true, true]);
});

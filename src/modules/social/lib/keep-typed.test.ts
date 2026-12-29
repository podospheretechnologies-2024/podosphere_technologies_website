import { expect, it } from 'vitest';
import { keepTyped, keepTypedRows } from './keep-typed';

const saved = { template: 'report' };
const typed = { template: 'typed' };
const changed = { template: 'changed' };

it('fills a form the first time and never over typed text', () => {
  expect(keepTyped(null, null, saved)).toBe(saved);
  // Read again, with the same or with new values.
  expect(keepTyped(typed, saved, { ...saved })).toBe(typed);
  expect(keepTyped(typed, saved, changed)).toBe(typed);
  // Nobody typed: the form follows the saved values.
  expect(keepTyped({ ...saved }, saved, changed)).toBe(changed);
  // Saved just now, so from here on it is not "typed" any more.
  expect(keepTyped(typed, { ...typed }, changed)).toBe(changed);
});

it('keeps only the client whose number is being typed', () => {
  const row = (customerId: string, phone: string | null) => ({ customerId, phone });
  const before = [row('a', null), row('b', null), row('gone', null)];
  const form = [row('a', '+91 98'), row('b', null), row('gone', '+91')];
  const next = [row('a', null), row('b', '+44'), row('new', null)];
  expect(keepTypedRows(form, before, next)).toEqual([
    row('a', '+91 98'),
    row('b', '+44'),
    row('new', null),
  ]);
});

import { describe, expect, it } from 'vitest';
import { ApiError } from '@/shared/lib/fetcher';
import { editBase, isClash } from './edit-clash';

describe('editBase', () => {
  const started = { title: 'Prices', text: 'Old' };
  const savedNow = { title: 'Prices', text: 'New' };

  it('stays with the version the person started from, also when a newer one was loaded', () => {
    expect(editBase(started, savedNow, false)).toEqual({ base: started, isNewer: false });
  });

  it('takes the newer one after the server refused', () => {
    expect(editBase(started, savedNow, true)).toEqual({ base: savedNow, isNewer: true });
  });

  it('shows no newer one when the server refused for another reason', () => {
    expect(editBase(started, { ...started }, true)).toEqual({ base: started, isNewer: false });
  });
});

it('knows a clash by its status', () => {
  expect(isClash(new ApiError(409, 'Someone changed this'))).toBe(true);
  expect(isClash(new ApiError(400, 'No'))).toBe(false);
  expect(isClash(new Error('No'))).toBe(false);
});

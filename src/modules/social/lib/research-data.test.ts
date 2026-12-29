import { describe, expect, it } from 'vitest';
import type { AccountNumbers, CompareAccount } from '../types/research';
import {
  COMPARE_ROWS,
  hiddenLikesText,
  highestIn,
  lengthText,
  mixText,
  readCompetitorInput,
} from './research-data';

const numbers = (over: Partial<AccountNumbers> = {}): AccountNumbers => ({
  followers: 1000,
  posts: 10,
  postsPerWeek: 2,
  mix: { reel: 0.5, carousel: 0, picture: 0.5 },
  usual: 30,
  usualRate: 3,
  bestKind: null,
  bestDay: null,
  ...over,
});
const account = (id: string, over: Partial<AccountNumbers> | null): CompareAccount => ({
  id,
  handle: `@${id}`,
  isOurs: id === 'ours',
  numbers: over && numbers(over),
  top: [],
  readAt: null,
  problem: null,
});
const row = (key: string) => COMPARE_ROWS.find((entry) => entry.key === key)!;

describe('readCompetitorInput', () => {
  it.each([
    ['@Brand.Name', 'brand.name'],
    ['brandname', 'brandname'],
    ['instagram.com/brand_name', 'brand_name'],
    ['https://www.instagram.com/brand.in/?igsh=abc', 'brand.in'],
  ])('reads %s as an account', (value, username) => {
    expect(readCompetitorInput(value)).toEqual({ kind: 'account', username });
  });

  it.each([
    ['brand.com', 'https://brand.com/'],
    [' http://shop.brand.co.in/tea ', 'http://shop.brand.co.in/tea'],
  ])('reads %s as a website', (value, url) => {
    expect(readCompetitorInput(value)).toEqual({ kind: 'site', url });
  });

  it.each([
    ['https://www.instagram.com/reel/abc/', /shows no account/],
    ['instagram.com', /shows no account/],
    ['facebook.com/brand', /Only Instagram/],
    ['Brand Name', /with @/],
    ['@brand name', /with @/],
    ['javascript:alert(1)', /with @/],
    ['http://localhost', /with @/],
  ])('says what is wrong with %s', (value, message) => {
    expect(readCompetitorInput(value)).toEqual({
      kind: 'unclear',
      message: expect.stringMatching(message),
    });
  });
});

describe('the compare table', () => {
  it('marks the highest only when one account has it', () => {
    const accounts = [account('ours', {}), account('b', { followers: 5000 }), account('c', null)];
    expect(highestIn(row('followers'), accounts)).toBe('b');
    expect(highestIn(row('usual'), accounts)).toBeNull();
    expect(highestIn(row('mix'), accounts)).toBeNull();
    expect(highestIn(row('followers'), [accounts[0], accounts[2]])).toBeNull();
  });

  it('says numbers in words that are not wrong for small ones', () => {
    expect(row('rate').text(numbers({ usualRate: 0.04 }))).toBe('0.04');
    expect(row('usual').missing(numbers({ usual: null, hiddenLikes: 10 }))).toBe(
      'Likes are hidden'
    );
    expect(mixText({ reel: 0.2, carousel: 0, picture: 0.8 })).toBe('Pictures 80%, Reels 20%');
    expect(hiddenLikesText(numbers())).toBeNull();
    expect(hiddenLikesText(numbers({ hiddenLikes: 2 }))).toMatch(/2 of 10/);
    expect(lengthText(12_300)).toBe('12,300 characters, about 5 pages');
  });
});

import { describe, expect, it } from 'vitest';
import { ApiError } from '@/shared/lib/fetcher';
import { freshUrl, oldNumbersText, refreshInterval, retryAfter, updatedAgo } from './saved-info';

const NOW = Date.parse('2026-12-29T06:00:00.000Z');
const ago = (seconds: number) => updatedAgo(new Date(NOW - seconds * 1000), NOW);

describe('updatedAgo', () => {
  it.each([
    [-5, 'just now'],
    [30, 'just now'],
    [60, '1 min ago'],
    [12 * 60 + 59, '12 min ago'],
    [3 * 3600, '3 h ago'],
    [23.9 * 3600, '23 h ago'],
    [24 * 3600, '1 day ago'],
    [2 * 86_400, '2 days ago'],
  ])('%s seconds: %s', (seconds, text) => expect(ago(seconds)).toBe(text));
});

it('asks for new numbers at the same address, with or without a query', () => {
  expect(freshUrl('/a?since=1')).toBe('/a?since=1&fresh=1');
  expect(freshUrl('/a/catalogs')).toBe('/a/catalogs?fresh=1');
});

it('looks again only while the numbers are being read', () => {
  const info = { readAt: null, notice: null };
  expect(refreshInterval({ ...info, refreshing: true })).toBe(5000);
  expect(refreshInterval({ ...info, refreshing: false })).toBe(0);
  expect(refreshInterval(undefined)).toBe(0);
});

it('tries again by itself only when that asks nothing of Meta or Google, for two minutes', () => {
  expect(retryAfter(new ApiError(429, 'Being asked right now.'), 1)).toBe(5000);
  expect(retryAfter(new ApiError(504, 'Request failed (504)'), 1)).toBe(5000);
  expect(retryAfter(new TypeError('Failed to fetch'), 24)).toBe(5000);
  expect(retryAfter(new ApiError(429, 'Limit.'), 25)).toBeNull();
  expect(retryAfter(new ApiError(502, 'Meta said no.'), 1)).toBeNull();
  expect(retryAfter(new Error('Other'), 1)).toBeNull();
});

it('tells a client about numbers older than 24 hours, in the time of the workspace', () => {
  const text = (readAt: string | null) => oldNumbersText('Google Ads', readAt, 'Asia/Kolkata', NOW);
  expect(text(null)).toBeNull();
  expect(text('2026-12-28T06:00:00.000Z')).toBeNull();
  expect(text('2026-12-28T05:00:00.000Z')).toMatch(
    /^Google Ads numbers are from 28 Dec 2026, 10:30.am\.$/
  );
});

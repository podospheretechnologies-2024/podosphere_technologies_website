import { describe, expect, it } from 'vitest';
import { fromMetaMinorUnits, isAdsLearning, previousAdsRange } from './ads';

describe('previousAdsRange', () => {
  it('shifts a custom range back by the same number of days', () => {
    expect(previousAdsRange({ mode: 'range', since: '2026-10-11', until: '2026-10-20' }, '2026-10-26')).toEqual({
      since: '2026-10-01',
      until: '2026-10-10',
    });
  });

  it('ends the day before the first day of the Meta preset, without overlap', () => {
    // On 26 Oct, last_7d is 19 to 25 Oct.
    expect(previousAdsRange({ mode: 'preset', datePreset: 'last_7d' }, '2026-10-26')).toEqual({
      since: '2026-10-12',
      until: '2026-10-18',
    });
    // last_30d is 26 Sep to 25 Oct.
    expect(previousAdsRange({ mode: 'preset', datePreset: 'last_30d' }, '2026-10-26')).toEqual({
      since: '2026-08-27',
      until: '2026-09-25',
    });
  });
});

describe('fromMetaMinorUnits', () => {
  it('turns paise into rupees and leaves whole-unit currencies alone', () => {
    expect(fromMetaMinorUnits(100000, 'INR')).toBe(1000);
    expect(fromMetaMinorUnits(100000, 'usd')).toBe(1000);
    expect(fromMetaMinorUnits(1000, 'JPY')).toBe(1000);
  });
});

describe('isAdsLearning', () => {
  it('is one rule for campaigns, ad sets and ads', () => {
    expect(isAdsLearning({ status: 'LEARNING_LIMITED', impressions: null })).toBe(true);
    expect(isAdsLearning({ status: 'ACTIVE', impressions: 1200 })).toBe(true);
    expect(isAdsLearning({ status: 'ACTIVE', impressions: 9000 })).toBe(false);
    expect(isAdsLearning({ status: 'ACTIVE', impressions: null })).toBe(false);
    expect(isAdsLearning({ status: 'PAUSED', impressions: 1200 })).toBe(false);
  });
});

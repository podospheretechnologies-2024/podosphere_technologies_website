import { describe, expect, it } from 'vitest';
import { fromMetaMinorUnits, isAdsLearning, previousAdsRange } from './ads';

describe('previousAdsRange', () => {
  it('is as long as the chosen range and ends the day before it', () => {
    expect(previousAdsRange({ since: '2026-10-11', until: '2026-10-20' })).toEqual({
      since: '2026-10-01',
      until: '2026-10-10',
    });
    expect(previousAdsRange({ since: '2026-10-26', until: '2026-10-26' })).toEqual({
      since: '2026-10-25',
      until: '2026-10-25',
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

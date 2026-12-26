import { describe, expect, it } from 'vitest';
import { GROWTH_TABS, growthTabLabel, parseGrowthTab } from './growth-tabs';

describe('parseGrowthTab', () => {
  it('accepts every tab of the desk', () => {
    expect(GROWTH_TABS).toHaveLength(13);
    for (const tab of GROWTH_TABS) expect(parseGrowthTab(tab.id)).toBe(tab.id);
  });

  it('returns null for a missing or unknown value', () => {
    for (const value of [null, undefined, '', 'Blogs', 'nope']) {
      expect(parseGrowthTab(value)).toBeNull();
    }
  });

  it('names a tab the way the desk shows it', () => {
    expect(growthTabLabel('blogs')).toBe('Blogs');
    expect(growthTabLabel('settings')).toBe('Setup');
  });
});

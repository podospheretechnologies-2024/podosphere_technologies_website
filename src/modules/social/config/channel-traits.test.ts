import { describe, expect, it } from 'vitest';
import {
  baseProvider,
  DAILY_NUMBER_PROVIDERS,
  hasAccountPicker,
  isOtherKind,
  preferPages,
  supportsFirstComment,
} from './channel-traits';

const channel = (providerIdentifier: string) => ({ providerIdentifier });

describe('channel traits', () => {
  it('knows a LinkedIn page as LinkedIn and leaves the rest alone', () => {
    expect(baseProvider('linkedin-page')).toBe('linkedin');
    for (const id of ['linkedin', 'google-business', 'unknown', 'constructor']) {
      expect(baseProvider(id)).toBe(id);
    }
  });

  it('has the first comment, the picker and the daily numbers where they were', () => {
    const all = ['facebook', 'instagram', 'linkedin', 'threads', 'youtube', 'pinterest'];
    expect(all.filter(supportsFirstComment)).toEqual(['facebook', 'instagram', 'linkedin']);
    expect(supportsFirstComment('linkedin-page')).toBe(true);
    expect([...all, 'linkedin-page'].filter(hasAccountPicker)).toEqual([
      'facebook',
      'instagram',
      'linkedin-page',
    ]);
    expect(DAILY_NUMBER_PROVIDERS).toEqual(['facebook', 'instagram', 'youtube', 'linkedin-page']);
  });

  it('takes the page instead of the profile, not both', () => {
    const [ig, profile, page] = ['instagram', 'linkedin', 'linkedin-page'].map(channel);
    expect(preferPages([ig, profile, page])).toEqual([ig, page]);
    expect(preferPages([ig, profile])).toEqual([ig, profile]);
    expect(isOtherKind(profile, page)).toBe(true);
    expect(isOtherKind(page, page)).toBe(false);
    expect(isOtherKind(ig, page)).toBe(false);
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { GUIDE_WORDS } from './guide-words';
import { guideUrl, openOrder, readTrail, shortUsd, storedText, writeTrail } from './guide.client';

afterEach(() => vi.unstubAllGlobals());

describe('trail of the guide', () => {
  it('comes back as it was written', () => {
    const tour = { kind: 'tour', step: 3, nav: 'ai-team' } as const;
    const steps = { kind: 'steps', id: 'schedule-post' } as const;
    expect(readTrail(writeTrail(tour))).toEqual(tour);
    expect(readTrail(writeTrail(steps))).toEqual(steps);
    expect(readTrail(writeTrail(null))).toBeNull();
  });

  it('is nothing when the storage holds something else', () => {
    for (const text of ['', 'tour', 'tour:x:calendar', 'steps:', 'steps:<b>', '{"step":1}'])
      expect(readTrail(text)).toBeNull();
  });
});

describe('openOrder', () => {
  it('keeps the dialog that was opened last in front, wherever it stands in the page', () => {
    expect(openOrder([], ['composer'])).toEqual(['composer']);
    expect(openOrder(['composer'], ['picker', 'composer'])).toEqual(['composer', 'picker']);
    expect(openOrder(['composer', 'picker'], ['composer'])).toEqual(['composer']);
  });
});

describe('storedText', () => {
  it('keeps a text and tells who follows', () => {
    const kept = new Map([['language', 'hi']]);
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => kept.get(key) ?? null,
        setItem: (key: string, value: string) => kept.set(key, value),
      },
    });
    const store = storedText('localStorage', 'language');
    const follow = vi.fn();
    const stop = store.follow(follow);
    expect(store.get()).toBe('hi');
    store.set('en');
    expect(kept.get('language')).toBe('en');
    expect(follow).toHaveBeenCalledTimes(1);
    stop();
    store.set('hi');
    expect(follow).toHaveBeenCalledTimes(1);
  });

  it('works without storage', () => {
    const blocked = () => {
      throw new Error('blocked');
    };
    vi.stubGlobal('window', { sessionStorage: { getItem: blocked, setItem: blocked } });
    const store = storedText('sessionStorage', 'trail');
    expect(store.get()).toBe('');
    store.set('steps:theme');
    expect(store.get()).toBe('steps:theme');
  });
});

describe('small helpers', () => {
  it('name the client in the address', () => {
    expect(guideUrl('c 1&x')).toBe('/api/social/guide?client=c+1%26x');
  });
  it('say a cost shortly', () => {
    expect([0.0004, 0.0041, 0.0098, 0.0234].map(shortUsd)).toEqual([
      '$0.001',
      '$0.004',
      '$0.01',
      '$0.02',
    ]);
  });
  it('have every word in both languages', () => {
    expect(Object.keys(GUIDE_WORDS.hi)).toEqual(Object.keys(GUIDE_WORDS.en));
  });
});

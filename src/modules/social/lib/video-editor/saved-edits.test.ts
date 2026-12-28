import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { findSavedEdit, newDraft, rememberEdit } from './saved-edits';
import { cuesFromText } from './subtitles';

const store = new Map<string, string>();
const edit = (id: string) => ({
  source: { id, url: `/${id}.mp4` },
  draft: { ...newDraft('#5B3DF5'), cues: cuesFromText('Aaj ka offer', { start: 0, end: 2 }, 3) },
});

beforeEach(() => {
  store.clear();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('saved edits', () => {
  it('gives each video its own edit and forgets the oldest', () => {
    for (let i = 0; i < 25; i++) rememberEdit(`new-${i}`, edit(`old-${i}`));
    expect(findSavedEdit('new-24')).toMatchObject({ source: { id: 'old-24' } });
    expect(findSavedEdit('new-24')?.draft.cues[0].words).toHaveLength(3);
    expect(findSavedEdit('new-0')).toBeNull();
    expect(findSavedEdit('old-24')).toBeNull();
  });

  it('survives anything that is stored', () => {
    const [key] = (rememberEdit('a', edit('b')), [...store.keys()]);
    for (const value of [
      '',
      '{',
      'null',
      '[null]',
      '[1]',
      '[["a",{"source":{"url":"x"}}]]',
      '{"a":1}',
    ]) {
      store.set(key, value);
      expect(findSavedEdit('a')).toBeNull();
    }
    store.set(key, JSON.stringify([{ mediaId: 'a', ...edit('b'), draft: { cues: [{}] } }]));
    expect(findSavedEdit('a')).toBeNull();
  });
});

import { expect, it } from 'vitest';
import { changesOf, conflictsOf, withEdit, type Edits } from './creator-edits';

type Form = { title: string; fee: string; allowed: boolean };
const saved: Form = { title: 'Reel', fee: '', allowed: false };

it('holds only what differs from what is saved', () => {
  let edits: Edits<Form> = withEdit({}, saved, 'fee', '500');
  edits = withEdit(edits, saved, 'title', 'Reels');
  expect(changesOf(edits, saved)).toEqual({ fee: '500', title: 'Reels' });
  // Typed back, it is no change, and later news is simply shown.
  edits = withEdit(edits, saved, 'title', 'Reel');
  expect(changesOf(edits, { ...saved, title: 'Story' })).toEqual({ fee: '500' });
});

it('names fields that somebody else changed as well, and no others', () => {
  let edits = withEdit({}, saved, 'fee', '500');
  const other = { ...saved, title: 'Story' };
  expect(conflictsOf(edits, other)).toEqual([]);
  const same = { ...saved, fee: '800' };
  expect(conflictsOf(edits, same)).toEqual(['fee']);
  // Typing on does not hide it.
  edits = withEdit(edits, same, 'fee', '5000');
  expect(conflictsOf(edits, same)).toEqual(['fee']);
  expect(conflictsOf(edits, { ...saved, fee: '5000' })).toEqual([]);
});

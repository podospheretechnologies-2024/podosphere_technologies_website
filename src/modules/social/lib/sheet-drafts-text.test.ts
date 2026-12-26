import { describe, expect, it } from 'vitest';
import { sheetDraftsText } from './sheet-drafts-text';

describe('sheetDraftsText', () => {
  it('says in one line what was added and why the rest was skipped', () => {
    const skipped = [
      { reason: 'No caption yet' },
      { reason: 'LinkedIn not connected' },
      { reason: 'No caption yet' },
    ];
    expect(sheetDraftsText({ created: 4, skipped, message: null })).toBe(
      'Added 4 drafts to the Calendar. Skipped 3 rows: No caption yet (2), LinkedIn not connected (1).'
    );
    expect(sheetDraftsText({ created: 1, skipped: [], message: null })).toBe(
      'Added 1 draft to the Calendar.'
    );
    expect(sheetDraftsText({ created: 0, skipped: [], message: null })).toBe(
      'No dated rows in the next 30 days.'
    );
    expect(sheetDraftsText({ created: 0, skipped: [], message: 'Choose a brand.' })).toBe(
      'Choose a brand.'
    );
  });
});

import { describe, expect, it } from 'vitest';
import { POST_DRAG_TYPE } from './calendar';
import { dragHasFiles, pastedFiles } from './file-drop';

const picture = new File(['x'], 'image.png', { type: 'image/png' });
const paste = (files: File[], text = '') => ({
  files: files as unknown as FileList,
  getData: (type: string) => (type === 'text/plain' ? text : ''),
});

describe('files that are dragged in', () => {
  it('knows them from a dragged post, text or link', () => {
    expect(dragHasFiles({ types: ['Files'] })).toBe(true);
    expect(dragHasFiles({ types: [POST_DRAG_TYPE] })).toBe(false);
    expect(dragHasFiles({ types: ['text/plain', 'text/uri-list'] })).toBe(false);
    expect(dragHasFiles(null)).toBe(false);
  });
});

describe('files that are pasted', () => {
  it('takes a copied picture or screenshot', () => {
    expect(pastedFiles(paste([picture]))).toEqual([picture]);
  });

  it('never takes a paste of text', () => {
    expect(pastedFiles(paste([], 'Hello'))).toEqual([]);
    expect(pastedFiles(null)).toEqual([]);
    // A cell copied in Excel: its text, and a picture of it.
    expect(pastedFiles(paste([picture], 'Total\t1200'))).toEqual([]);
  });

  it('takes files copied on a Mac, which come with their names as text', () => {
    const plan = new File(['x'], 'plan.pdf', { type: 'application/pdf' });
    expect(pastedFiles(paste([picture, plan], 'image.png\nplan.pdf'))).toHaveLength(2);
    expect(pastedFiles(paste([plan], '/Users/me/plan.pdf'))).toHaveLength(1);
    expect(pastedFiles(paste([plan], 'see plan.pdf please'))).toEqual([]);
  });
});

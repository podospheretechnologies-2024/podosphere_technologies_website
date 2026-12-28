import { describe, expect, it } from 'vitest';
import { unsupportedByContent, unsupportedByName } from './unsupported-file';

const bytes = (text: string) => new TextEncoder().encode(text.padEnd(16, '\0'));

describe('unsupported files', () => {
  it('knows them by the name and type the browser gives', () => {
    expect(unsupportedByName({ name: 'IMG_1.HEIC', type: '' })).toBe('heic');
    expect(unsupportedByName({ name: 'IMG_1.MOV', type: 'video/quicktime' })).toBe('mov');
    expect(unsupportedByName({ name: 'plan.pdf', type: 'application/pdf' })).toBe('pdf');
    expect(unsupportedByName({ name: 'a.jpg', type: 'image/jpeg' })).toBeNull();
    expect(unsupportedByName({ name: 'noextension', type: '' })).toBeNull();
  });

  it('knows them by their first bytes, also when they are renamed', () => {
    expect(unsupportedByContent(bytes('%PDF-1.7'))).toBe('pdf');
    expect(unsupportedByContent(bytes('\0\0\0\x14ftypqt  '))).toBe('mov');
    expect(unsupportedByContent(bytes('\0\0\0\x18ftypheic'))).toBe('heic');
    expect(unsupportedByContent(bytes('\0\0\0\x18ftypisom'))).toBeNull();
    expect(unsupportedByContent(bytes('hello'))).toBeNull();
  });
});

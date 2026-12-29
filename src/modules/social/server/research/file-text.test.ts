import { deflateSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { SOURCE_LIMITS } from '../../config/research';
import {
  assertReadableFile,
  cleanCsv,
  cutText,
  decodeText,
  readFileText,
  readPdfText,
  wrongLetters,
} from './file-text';

/** The smallest PDF with one line of text on each page. */
function makePdf(pages: readonly string[]): Uint8Array {
  return pdfOf(
    pages.map((text) => ({ stream: text ? `BT /F1 12 Tf 40 700 Td (${text}) Tj ET` : '' }))
  );
}

/** 300 KB on the disk, two million words once it is open. */
function bombPdf(): Uint8Array {
  const words = Array.from(
    { length: 100 },
    (_, index) => `1 0 0 1 ${40 + (index % 50) * 9} ${700 - index * 3} Tm (ab) Tj `
  ).join('');
  const text = `BT /F1 12 Tf ${words.repeat(20_000)}ET`;
  return pdfOf([{ stream: deflateSync(text).toString('latin1'), filter: '/Filter /FlateDecode' }]);
}

function pdfOf(pages: readonly { stream: string; filter?: string }[]): Uint8Array {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ...pages.flatMap(({ stream, filter = '' }, i) => [
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Contents ${5 + i * 2} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`,
      `<< /Length ${stream.length} ${filter} >>\nstream\n${stream}\nendstream`,
    ]),
  ];
  let body = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const offset = body.length;
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  body += offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  body += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new Uint8Array(Buffer.from(body, 'latin1'));
}

const bytes = (text: string) => new TextEncoder().encode(text);
const LINE = 'Loose leaf tea for families who like it strong.';
const KRUTI =
  'gekjs mRikn esa vPNh pk; gS vkSj xzkgdksa dks ilan gS ;g pk; ds fy, gS vkSj esa dh gS';

describe('readPdfText', () => {
  it('reads all pages in order and leaves the given bytes usable', async () => {
    const pdf = makePdf([`One. ${LINE}`, `Two. ${LINE}`]);
    const { text, note } = await readPdfText(pdf);
    expect(text).toBe(`One. ${LINE}\n\nTwo. ${LINE}`);
    expect(note).toBeNull();
    expect(pdf.byteLength).toBeGreaterThan(0);
  });

  it('refuses a scan, old Hindi fonts and a broken file, each in words', async () => {
    await expect(readPdfText(makePdf(['', '']))).rejects.toThrow(/scan/);
    await expect(readPdfText(makePdf([KRUTI]))).rejects.toThrow(/old Hindi font/);
    await expect(readPdfText(bytes('%PDF-1.4 nothing'))).rejects.toThrow(/could not be opened/);
  });

  it('says when many pages are pictures', async () => {
    const { note } = await readPdfText(makePdf([LINE, '', '']));
    expect(note).toBe('2 of 3 pages have almost no text, they may be pictures.');
  });

  it('stops when it takes too long and says how far it came', async () => {
    const pages = Array.from({ length: 12 }, (_, index) => `${index + 1}. ${LINE}`);
    const { text, note } = await readPdfText(makePdf(pages), 0);
    expect(text).toContain('5. Loose');
    expect(text).not.toContain('6. Loose');
    expect(note).toBe('Read up to page 5 of 12.');
  });

  it('refuses a small file that unpacks to a lot, and the website goes on meanwhile', async () => {
    const pdf = bombPdf();
    expect(pdf.byteLength).toBeLessThan(500_000);
    let last = performance.now();
    let longest = 0;
    const clock = setInterval(() => {
      longest = Math.max(longest, performance.now() - last);
      last = performance.now();
    }, 10);
    const reading = readPdfText(pdf);
    // One at a time: a second one would need the same again.
    await expect(readPdfText(makePdf([LINE]))).rejects.toMatchObject({ status: 503 });
    await expect(reading).rejects.toThrow('too heavy');
    clearInterval(clock);
    expect(longest).toBeLessThan(1000);
    expect((await readPdfText(makePdf([LINE]))).text).toBe(LINE);
  }, 40_000);
});

describe('decodeText', () => {
  const HINDI = 'नाम,दाम\nचाय,₹120';
  it('reads UTF-8 and UTF-16, with and without a mark', () => {
    const utf16 = (text: string) => new Uint8Array(Buffer.from(text, 'utf16le'));
    expect(decodeText(bytes(`\uFEFF${HINDI}`))).toBe(HINDI);
    expect(decodeText(utf16(`\uFEFF${HINDI}`))).toBe(HINDI);
    expect(decodeText(utf16('name,price\ntea,120'))).toBe('name,price\ntea,120');
    const swapped = Buffer.from(`\uFEFF${HINDI}`, 'utf16le').swap16();
    expect(decodeText(new Uint8Array(swapped))).toBe(HINDI);
  });

  it('falls back to what Excel on Windows saves, not for a file cut in a character', () => {
    expect(decodeText(new Uint8Array([0x63, 0x61, 0x66, 0xe9]))).toBe('café');
    expect(decodeText(bytes('चाय').subarray(0, 8), true)).toBe('चा');
  });
});

describe('readFileText', () => {
  it('keeps a CSV as lines with the names of the columns first', async () => {
    expect(cleanCsv('sep=;\n,,,\nname;price\n;;\ntea;120')).toBe('name;price\ntea;120');
    const { text } = await readFileText('Prices.CSV', bytes('\r\nname,price\r\ntea,120\r\n,\r\n'));
    expect(text).toBe('name,price\ntea,120');
  });

  it('cuts a long text at a line and says so', async () => {
    const { text, note } = await readFileText('a.txt', bytes(`${LINE}\n`.repeat(3000)));
    expect(text.length).toBeLessThanOrEqual(SOURCE_LIMITS.text);
    expect(text.endsWith('strong.')).toBe(true);
    expect(note).toBe('Only the first 60,000 characters were kept.');
  });

  it('goes by the first bytes and not by the name', async () => {
    expect((await readFileText('really-a-pdf.txt', makePdf([LINE]))).text).toBe(LINE);
    const zip = new Uint8Array([0x50, 0x4b, 3, 4, 0, 0, 0, 0]);
    await expect(readFileText('table.csv', zip)).rejects.toThrow(/Excel or Word/);
    await expect(readFileText('a.pdf', bytes(LINE))).rejects.toThrow(/not a PDF/);
    await expect(
      readFileText('a.txt', new Uint8Array([1, 2, 3, 4, 5, 6, 7, 14, 15]))
    ).rejects.toThrow(/not a text file/);
    await expect(readFileText('a.txt', new Uint8Array())).rejects.toThrow(/empty/);
  });

  it('notices letters that Excel lost', async () => {
    const lost = `name,price\n${'?????? ????,120\n'.repeat(20)}`;
    await expect(readFileText('a.csv', bytes(lost))).rejects.toThrow(/CSV UTF-8/);
  });

  it('stays quick with a file made of spaces', async () => {
    const start = performance.now();
    await readFileText('a.txt', bytes(`a${' '.repeat(3_000_000)}b`));
    expect(performance.now() - start).toBeLessThan(1500);
  });

  it('says what to do with other files', () => {
    expect(() => assertReadableFile('list.xlsx')).toThrow(/CSV UTF-8/);
    expect(() => assertReadableFile('plan.docx')).toThrow(/as PDF/);
    expect(() => assertReadableFile('photo.JPG')).toThrow(/picture/);
    expect(() => assertReadableFile('noname')).toThrow(/PDF, CSV, TXT or MD/);
    expect(() => assertReadableFile('notes.md')).not.toThrow();
  });
});

describe('wrongLetters', () => {
  it('knows old Hindi fonts and lost letters from real text', () => {
    expect(wrongLetters(KRUTI)).toMatch(/old Hindi font/);
    expect(wrongLetters('\uE001\uE002\uFFFD tea')).toMatch(/wrong letters/);
    expect(wrongLetters('हमारी चाय परिवारों के लिए है और अच्छी है')).toBeNull();
    expect(wrongLetters('Über die Straße, déjà vu à la crème brûlée')).toBeNull();
    expect(wrongLetters('Nintendo ds and gb games, dk edition')).toBeNull();
  });
});

describe('cutText', () => {
  it('never leaves half a character', () => {
    expect(cutText('ab😀cd', 3)).toBe('ab');
    expect(cutText('short', 10)).toBe('short');
  });
});

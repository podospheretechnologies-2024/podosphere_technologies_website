import 'server-only';
import { HttpError } from '@/shared/server/http-error';
import { SOURCE_FILE_TYPES, SOURCE_LIMITS } from '../../config/research';

/** Turns a file that a person chose into plain text. The file itself is never kept. */

export interface ReadText {
  text: string;
  /** What the team should know, e.g. that only the first part was kept. */
  note: string | null;
}

const PDF_MAX_PAGES = 200;
/** Between two pages; one page alone cannot be stopped. */
const PDF_MAX_MS = 20_000;
/** Pages read at once, so that the text limit and the time limit are looked at in between. */
const PDF_BATCH = 5;
/** Less than this on a page is a page number or nothing: the page is a picture. */
const PAGE_MIN_LETTERS = 20;
const FILE_MIN_LETTERS = 20;

const SCAN =
  'No text was found in this PDF. It is probably a scan or made of pictures. Write the important parts in a note.';
const OLD_FONT =
  'This file uses an old Hindi font, so its text comes out as wrong letters. Save it with a Unicode font, or write the important parts in a note.';
const BROKEN =
  'The text of this file comes out as wrong letters. Copy the important parts into a note.';

const lettersOf = (text: string) => text.match(/\p{L}/gu)?.length ?? 0;

/** Line breaks alike, no control characters, no half characters, no long gaps. */
export function cleanText(text: string): string {
  return text
    .toWellFormed()
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\uFEFF]/g, '')
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Cut at the end of a line, or of a word when the line is long. */
export function cutText(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text
    .slice(0, max)
    .toWellFormed()
    .replace(/\uFFFD$/, '');
  const line = cut.lastIndexOf('\n');
  if (line > max * 0.9) return cut.slice(0, line).trimEnd();
  const space = cut.lastIndexOf(' ');
  return (space > max * 0.9 ? cut.slice(0, space) : cut).trimEnd();
}

/** Within the limit of a source, and a note when something was cut. */
export function keepWithinLimit(text: string, notes: readonly (string | null)[] = []): ReadText {
  const kept = cutText(text, SOURCE_LIMITS.text);
  const cut =
    kept.length < text.length
      ? `Only the first ${SOURCE_LIMITS.text.toLocaleString('en-IN')} characters were kept.`
      : null;
  return { text: kept, note: [cut, ...notes].filter(Boolean).join(' ') || null };
}

// ------------------------------------------------------------------------------ wrong letters

/**
 * Before Unicode, Hindi was typed with fonts that draw Hindi over Latin letters (Kruti Dev,
 * DevLys). Without the font "है" is "gS". These short words are in every such text and in no other.
 */
const OLD_HINDI_WORDS = new Set([
  'gS',
  'gSA',
  'gSa',
  'esa',
  'dks',
  'dk',
  'dh',
  'ds',
  'vkSj',
  'ugha',
  'fd',
  'fy,',
  ';g',
  'Hkh',
  'djus',
  'gks',
]);
const OLD_WORDS_SHARE = 0.05;
const OLD_WORDS_KINDS = 3;
/** Other old fonts use the signs between the letters of a Latin alphabet. */
const ODD_SHARE = 0.25;
const BROKEN_SHARE = 0.05;

/** In words why the text cannot be used, or null. */
export function wrongLetters(text: string): string | null {
  const visible = text.replace(/\s+/g, '');
  if (!visible) return null;
  const broken = visible.match(/[\uFFFD\uE000-\uF8FF]/g)?.length ?? 0;
  if (broken / visible.length > BROKEN_SHARE) return BROKEN;
  const words = text.split(/\s+/).filter(Boolean);
  const old = words.filter((word) => OLD_HINDI_WORDS.has(word));
  if (old.length / words.length > OLD_WORDS_SHARE && new Set(old).size >= OLD_WORDS_KINDS) {
    return OLD_FONT;
  }
  const odd = visible.match(/[\u00A1-\u00FF\u0192\u02C6\u02DC\u2020-\u2022\u2030]/g)?.length ?? 0;
  return odd / visible.length > ODD_SHARE ? OLD_FONT : null;
}

// ---------------------------------------------------------------------------------------- PDF

async function openPdf(bytes: Uint8Array) {
  // Large, and needed only when somebody adds a PDF.
  const { extractText, getDocumentProxy } = await import('unpdf');
  try {
    // PDF.js takes the memory of what it is given, so it gets a copy.
    return { extractText, pdf: await getDocumentProxy(bytes.slice()) };
  } catch (error) {
    if ((error as { name?: unknown }).name === 'PasswordException') {
      throw new HttpError(422, 'This PDF has a password. Save a copy without one and add that.');
    }
    throw new HttpError(422, 'This PDF could not be opened. The file may be damaged.');
  }
}

/** `now` is a clock in milliseconds, for tests. */
export async function readPdfText(
  bytes: Uint8Array,
  now: () => number = () => performance.now()
): Promise<ReadText> {
  const start = now();
  const { extractText, pdf } = await openPdf(bytes);
  try {
    const total = pdf.numPages;
    const last = Math.min(total, PDF_MAX_PAGES);
    const pages: string[] = [];
    let length = 0;
    let isSlow = false;
    while (pages.length < last && length <= SOURCE_LIMITS.text && !isSlow) {
      const numbers = Array.from(
        { length: Math.min(PDF_BATCH, last - pages.length) },
        (_, index) => pages.length + index + 1
      );
      const { text } = await extractText(pdf, { pages: numbers, mergePages: false }).catch(() => {
        throw new HttpError(422, 'This PDF could not be read. The file may be damaged.');
      });
      for (const page of text) {
        pages.push(cleanText(page));
        length += page.length;
      }
      isSlow = now() - start > PDF_MAX_MS;
    }
    const text = pages.filter(Boolean).join('\n\n');
    if (lettersOf(text) < FILE_MIN_LETTERS) throw new HttpError(422, SCAN);
    const wrong = wrongLetters(text);
    if (wrong) throw new HttpError(422, wrong);

    const pictures = pages.filter((page) => lettersOf(page) < PAGE_MIN_LETTERS).length;
    return keepWithinLimit(text, [
      pages.length < total ? `Read up to page ${pages.length} of ${total}.` : null,
      pictures > pages.length / 3
        ? `${pictures} of ${pages.length} pages have almost no text, they may be pictures.`
        : null,
    ]);
  } finally {
    await pdf.loadingTask.destroy().catch(() => undefined);
  }
}

// --------------------------------------------------------------------------------- text files

/** Far more than what is kept of a source, whatever the script. */
const TEXT_FILE_BYTES = 1024 * 1024;

const startsWith = (bytes: Uint8Array, ...signature: number[]) =>
  signature.every((value, index) => bytes[index] === value);

function encodingOf(bytes: Uint8Array): string {
  if (startsWith(bytes, 0xff, 0xfe)) return 'utf-16le';
  if (startsWith(bytes, 0xfe, 0xff)) return 'utf-16be';
  // Without a mark: every second byte of Latin text and of digits is zero.
  const start = bytes.subarray(0, 2000);
  const zeros = [0, 0];
  start.forEach((value, index) => {
    if (value === 0) zeros[index % 2] += 1;
  });
  if (zeros[1] > start.length / 8 && zeros[0] < zeros[1] / 4) return 'utf-16le';
  if (zeros[0] > start.length / 8 && zeros[1] < zeros[0] / 4) return 'utf-16be';
  return 'utf-8';
}

/** UTF-8 and UTF-16, else what Excel on Windows saves. `isPart`: it may end in a character. */
export function decodeText(bytes: Uint8Array, isPart = false): string {
  const encoding = encodingOf(bytes);
  try {
    const decoder = new TextDecoder(encoding, { fatal: encoding === 'utf-8' });
    return decoder.decode(bytes, { stream: isPart });
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

function readPlainText(bytes: Uint8Array): string {
  const raw = decodeText(bytes.subarray(0, TEXT_FILE_BYTES), bytes.length > TEXT_FILE_BYTES);
  const control = raw.match(/[\u0000-\u0008\u000E-\u001F]/g)?.length ?? 0;
  if (control > raw.length / 100) {
    throw new HttpError(422, 'This is not a text file, whatever its name says.');
  }
  // Excel writes a question mark for each letter that its usual CSV cannot hold.
  const lost = (raw.match(/\?{3,}/g) ?? []).join('').length;
  if (lost > 30 && lost > raw.length / 20) {
    throw new HttpError(
      422,
      'The letters of this file were lost when it was saved. In Excel choose "CSV UTF-8" and add it again.'
    );
  }
  const wrong = wrongLetters(raw);
  if (wrong) throw new HttpError(422, wrong);
  return cleanText(raw);
}

/** The lines stay as they are, the names of the columns first. Lines without a value go. */
export function cleanCsv(text: string): string {
  return text
    .split('\n')
    .filter((line) => /[^\s,;"]/.test(line) && !/^sep=.$/i.test(line))
    .join('\n');
}

// ---------------------------------------------------------------------------------------- all

const WHAT_TO_DO: [RegExp, string][] = [
  [/^(xlsx?|xlsm|ods|numbers)$/, 'Save the Excel file as CSV UTF-8 first, then add the CSV.'],
  [/^(docx?|odt|rtf|pages)$/, 'Save the Word file as PDF first, then add the PDF.'],
  [/^(pptx?|odp|key)$/, 'Save the presentation as PDF first, then add the PDF.'],
  [
    /^(png|jpe?g|webp|gif|heic|avif|svg)$/,
    'A picture cannot be read here. Write what it says in a note.',
  ],
  [/^(mp4|mov|webm|mp3|m4a|wav)$/, 'Videos and sound cannot be read here. See the Reels step.'],
];

export function fileExtension(fileName: string): string {
  return /\.([a-z0-9]{1,8})$/i.exec(fileName.trim())?.[1].toLowerCase() ?? '';
}

/** Thrown before the file is read, when its name already says that it cannot be. */
export function assertReadableFile(fileName: string): void {
  const extension = fileExtension(fileName);
  if ((SOURCE_FILE_TYPES as readonly string[]).includes(extension)) return;
  throw new HttpError(
    415,
    WHAT_TO_DO.find(([pattern]) => pattern.test(extension))?.[1] ??
      'Choose a PDF, CSV, TXT or MD file.'
  );
}

export async function readFileText(fileName: string, bytes: Uint8Array): Promise<ReadText> {
  assertReadableFile(fileName);
  if (bytes.length === 0) throw new HttpError(422, 'This file is empty.');
  // The first bytes say what it is; the name can be wrong.
  if (startsWith(bytes, 0x25, 0x50, 0x44, 0x46)) return readPdfText(bytes);
  if (fileExtension(fileName) === 'pdf') {
    throw new HttpError(422, 'This is not a PDF, whatever its name says.');
  }
  if (startsWith(bytes, 0x50, 0x4b, 0x03, 0x04) || startsWith(bytes, 0xd0, 0xcf, 0x11, 0xe0)) {
    throw new HttpError(
      422,
      'This is an Excel or Word file with another name. Save it as CSV UTF-8 or as PDF first.'
    );
  }
  const text = readPlainText(bytes);
  const kept = fileExtension(fileName) === 'csv' ? cleanCsv(text) : text;
  if (!/[\p{L}\p{N}]/u.test(kept)) throw new HttpError(422, 'There is no text in this file.');
  return keepWithinLimit(kept);
}

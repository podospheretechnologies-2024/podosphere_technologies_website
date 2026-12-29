import 'server-only';
import { HttpError } from '@/shared/server/http-error';
import { fetchWebPage } from '../ai/web-page';
import { cleanText, keepWithinLimit, type ReadText } from './file-text';

/** `fetchWebPage` keeps this many characters of a page. */
const PAGE_TEXT_MAX = 20_000;
/** Less than this is a menu or a "please log in". */
const PAGE_MIN_LETTERS = 80;

const NOTHING =
  'No text could be read on this page. It may be built by scripts or need a login. Copy the text into a note.';

const LOGIN_SITES: [RegExp, string][] = [
  [/(^|\.)(instagram\.com|instagr\.am)$/, 'Instagram'],
  [/(^|\.)(facebook\.com|fb\.com|fb\.watch|fb\.me)$/, 'Facebook'],
  [/(^|\.)(linkedin\.com|lnkd\.in)$/, 'LinkedIn'],
  [/(^|\.)(x\.com|twitter\.com|t\.co)$/, 'X'],
  [/(^|\.)threads\.(net|com)$/, 'Threads'],
  [/(^|\.)tiktok\.com$/, 'TikTok'],
  [/(^|\.)(pinterest\.[a-z.]{2,6}|pin\.it)$/, 'Pinterest'],
];

/** In words why a link gives nothing, known before or after it was opened. Null = try it. */
export function unreadableLink(address: string): string | null {
  const { hostname, pathname } = new URL(address);
  const host = hostname.toLowerCase();
  const site = LOGIN_SITES.find(([pattern]) => pattern.test(host))?.[1];
  if (site === 'Instagram') {
    return 'Instagram shows its pages only after a login, so this link cannot be read. Add the account in the Competitors step, or copy the text into a note.';
  }
  if (site) {
    return `${site} shows its pages only after a login, so this link cannot be read. Copy the text into a note.`;
  }
  if (/(^|\.)(youtube\.com|youtu\.be)$/.test(host)) {
    return 'A video page has no text to read. Write what it says in a note.';
  }
  if (
    /^(docs|drive|sheets)\.google\.com$|(^|\.)(dropbox\.com|sharepoint\.com|1drv\.ms|onedrive\.live\.com)$/.test(
      host
    )
  ) {
    return 'A shared file cannot be read by its link. Download it as PDF or CSV and add it as a file.';
  }
  if (/\.(pdf|csv|xlsx?|docx?|pptx?)$/i.test(pathname)) {
    return 'This link is a file. Download it and add it as a file.';
  }
  return null;
}

function assertReadable(address: string) {
  const problem = unreadableLink(address);
  if (problem) throw new HttpError(422, problem);
}

export interface ReadLink extends ReadText {
  title: string | null;
}

/** The text of a public page. Throws in words when there is none. */
export async function readLink(url: string): Promise<ReadLink> {
  assertReadable(url);
  const page = await fetchWebPage(url).catch((error: unknown) => {
    const message = error instanceof HttpError ? error.message : '';
    if (/status (401|403|429|451|503)/.test(message)) {
      throw new HttpError(
        422,
        'This website does not let apps read the page. Copy the text into a note.'
      );
    }
    if (/status (404|410)/.test(message)) {
      throw new HttpError(422, 'There is no page at this address. Check the link.');
    }
    if (/readable text/.test(message)) throw new HttpError(422, NOTHING);
    throw error;
  });
  // A short link can lead to a page behind a login.
  assertReadable(page.url);
  const text = cleanText(page.text);
  if ((text.match(/[\p{L}\p{N}]/gu)?.length ?? 0) < PAGE_MIN_LETTERS) {
    throw new HttpError(422, NOTHING);
  }
  return {
    title: page.title,
    ...keepWithinLimit(text, [
      page.text.length >= PAGE_TEXT_MAX ? 'Only the first part of this long page was kept.' : null,
    ]),
  };
}

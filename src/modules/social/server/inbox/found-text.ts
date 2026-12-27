const FOUND_TEXT_MAX = 120;
const BEFORE_MATCH = 40;

/** The part of a message around the words that were searched, on one line, for the chat list. */
export function foundTextIn(body: string, search: string): string {
  const text = body.replace(/\s+/g, ' ').trim();
  // The database also ignores accents, so the words may not be found again here.
  const at = Math.max(text.toLowerCase().indexOf(search.toLowerCase()), 0);
  const start = Math.max(at - BEFORE_MATCH, 0);
  const cut = text.slice(start, start + FOUND_TEXT_MAX);
  return `${start > 0 ? '…' : ''}${cut}${start + FOUND_TEXT_MAX < text.length ? '…' : ''}`;
}

/** True when the row itself already shows why the chat was found. */
export function showsSearch(
  row: { contactName: string | null; lastPreview: string | null },
  search: string
): boolean {
  const words = search.toLowerCase();
  return [row.contactName, row.lastPreview].some((text) => text?.toLowerCase().includes(words));
}

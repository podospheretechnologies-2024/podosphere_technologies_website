const TITLE_MAX = 60;

/** The first words of a post in quotes, to say which one is meant; null for a post without text. */
export function postTitle(content: string | null | undefined): string | null {
  const text = (content ?? '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return null;
  if (text.length <= TITLE_MAX) return `"${text}"`;
  // Whole words, unless the text has none that end in time. Array.from keeps an emoji whole.
  const cut = Array.from(text).slice(0, TITLE_MAX).join('');
  const lastSpace = cut.lastIndexOf(' ');
  return `"${(lastSpace > TITLE_MAX / 2 ? cut.slice(0, lastSpace) : cut).trimEnd()}…"`;
}

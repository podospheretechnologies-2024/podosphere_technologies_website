/** Puts one suggestion into the text of a post. Pure helpers for the composer. */
const HASHTAG = /#[\p{L}\p{M}\p{N}_]+/gu;
const ONLY_HASHTAGS = /^(?:#[\p{L}\p{M}\p{N}_]+)+$/u;
const ONLY_SYMBOLS = /^[^\p{L}\p{N}#@]+$/u;

/**
 * The hashtags at the end of a post, apart from its text. One hashtag that ends a sentence ("made in
 * #Jaipur") belongs to the text; one on a line of its own, or two and more, do not.
 */
export function splitHashtags(content: string): { text: string; tags: string } {
  const text = content.trimEnd();
  const parts = text.split(/(\s+)/);
  let from = parts.length;
  let count = 0;
  for (let index = parts.length - 1; index >= 0; index -= 2) {
    if (ONLY_HASHTAGS.test(parts[index])) {
      count += 1;
      from = index;
    } else if (!ONLY_SYMBOLS.test(parts[index])) {
      break;
    }
  }
  const startsLine = from === 0 || parts[from - 1]?.includes('\n');
  if (count === 0 || (count === 1 && !startsLine)) return { text, tags: '' };
  return { text: parts.slice(0, from).join('').trimEnd(), tags: parts.slice(from).join('') };
}

function join(text: string, tags: string): string {
  return [text, tags].filter(Boolean).join('\n\n');
}

/** The new first line in place of the old one; above a post that is a single paragraph. */
export function putOpening(content: string, opening: string): string {
  const { text, tags } = splitHashtags(content);
  const [, ...rest] = text.trimStart().split('\n');
  return join(rest.length ? [opening, ...rest].join('\n') : join(opening, text.trim()), tags);
}

/** A new caption; the hashtags of the post stay. */
export function putCaption(content: string, caption: string): string {
  return join(caption.trim(), splitHashtags(content).tags);
}

/** One more sentence at the end of the text, before the hashtags. */
export function putLine(content: string, line: string): string {
  const { text, tags } = splitHashtags(content);
  return join(join(text, line), tags);
}

/** These hashtags in place of the ones at the end. */
export function putHashtags(content: string, tags: readonly string[]): string {
  return join(splitHashtags(content).text, tags.join(' '));
}

/** The first comment keeps its words and gets these hashtags. */
export function hashtagsToComment(comment: string, tags: readonly string[]): string {
  return putHashtags(comment, tags);
}

/** For search, a word counts when it is in the text in any case, also as a hashtag. */
export function hasKeyword(content: string, word: string): boolean {
  const plain = (value: string) => value.toLowerCase().replace(/\s+/g, ' ');
  return (
    plain(content).includes(plain(word)) ||
    plain(content).includes(`#${plain(word).replace(/ /g, '')}`)
  );
}

export function hasAllTags(text: string, tags: readonly string[]): boolean {
  const present = new Set((text.match(HASHTAG) ?? []).map((tag) => tag.toLowerCase()));
  return tags.length > 0 && tags.every((tag) => present.has(tag.toLowerCase()));
}

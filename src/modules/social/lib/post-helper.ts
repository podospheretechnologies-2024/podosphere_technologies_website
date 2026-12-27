/** Puts one suggestion into the text of a post. Pure helpers for the composer. */
const HASHTAG = /#[\p{L}\p{M}\p{N}_]+/gu;
/** Hashtags at the very end, with nothing but spaces and line breaks between them. */
const LAST_HASHTAGS = /(?:^|\s)((?:#[\p{L}\p{M}\p{N}_]+\s*)+)$/u;

export function splitHashtags(content: string): { text: string; tags: string } {
  const text = content.trimEnd();
  const match = text.match(LAST_HASHTAGS);
  if (!match) return { text, tags: '' };
  return { text: text.slice(0, match.index).trimEnd(), tags: match[1].trim() };
}

function join(text: string, tags: string): string {
  return [text, tags].filter(Boolean).join('\n\n');
}

/** The new first line in place of the old one. */
export function putOpening(content: string, opening: string): string {
  const { text, tags } = splitHashtags(content);
  const lines = text.trimStart().split('\n');
  return join([opening, ...lines.slice(1)].join('\n'), tags);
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

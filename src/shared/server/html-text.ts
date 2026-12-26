import 'server-only';

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (entity, code: string) => {
    if (!code.startsWith('#')) {
      return NAMED_ENTITIES[code.toLowerCase()] ?? entity;
    }
    const isHex = code[1] === 'x' || code[1] === 'X';
    const point = parseInt(code.slice(isHex ? 2 : 1), isHex ? 16 : 10);
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : entity;
  });
}

/**
 * Replaces everything from an opening match to its closing match with a space. One pass, forward only:
 * a lazy regex starts over at every opening that is never closed, and a page of 2 MB made of those
 * keeps the whole server busy for minutes.
 */
export function dropBetween(html: string, open: RegExp, closeOf: (opening: RegExpExecArray) => string): string {
  const unclosed = new Set<string>(); // Nothing closes these in the rest of the page.
  const kept: string[] = [];
  let from = 0;
  for (let start = open.exec(html); start; start = open.exec(html)) {
    const name = closeOf(start);
    if (unclosed.has(name)) continue;
    const close = new RegExp(name, 'gi');
    close.lastIndex = open.lastIndex;
    if (!close.test(html)) {
      unclosed.add(name);
      continue;
    }
    kept.push(html.slice(from, start.index));
    from = open.lastIndex = close.lastIndex;
  }
  return [...kept, html.slice(from)].join(' ');
}

// Readable plain text from an HTML fragment: scripts and chrome are dropped,
// block elements become line breaks.
export function htmlToText(html: string): string {
  const content = dropBetween(
    dropBetween(
      html,
      /<(script|style|noscript|svg|template|iframe|nav|footer|form)\b/gi,
      ([, tag]) => `</${tag.toLowerCase()}>`
    ),
    /<!--/g,
    () => '-->'
  ).replace(/<br\s*\/?>|<\/(p|div|h[1-6]|li|tr|section|article|blockquote)>/gi, '\n');
  return decodeEntities(dropBetween(content, /<(?=[^>])/g, () => '>'))
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

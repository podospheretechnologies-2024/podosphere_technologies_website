export type TextPart = { text: string; href?: string };

const URL_PATTERN = /https?:\/\/[^\s<>"]+/gi;
/** Punctuation that belongs to the sentence, not to the link in it. */
const TRAILING = /[.,;:!?'")\]}*]+$/;

function isHttpUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

/** Splits plain text into text and http(s) links, so React can render both without any HTML. */
export function linkParts(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let end = 0;
  for (const match of text.matchAll(URL_PATTERN)) {
    const href = match[0].replace(TRAILING, '');
    if (!isHttpUrl(href)) continue;
    if (match.index > end) parts.push({ text: text.slice(end, match.index) });
    parts.push({ text: href, href });
    end = match.index + href.length;
  }
  if (end < text.length) parts.push({ text: text.slice(end) });
  return parts;
}

/** File addresses the app may show: its own routes (`/api/…`) or http(s). Never `javascript:` etc. */
export function isSafeFileUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  return /^\/[^/\\]/.test(value) || (/^https?:\/\//i.test(value) && isHttpUrl(value));
}

/** Some providers store the platform's home page when it gives no post link. That is not a permalink. */
export function postLink(...candidates: (string | null | undefined)[]): string | null {
  for (const candidate of candidates) {
    if (!candidate || !URL.canParse(candidate)) continue;
    const url = new URL(candidate);
    if (['http:', 'https:'].includes(url.protocol) && url.pathname !== '/') return candidate;
  }
  return null;
}

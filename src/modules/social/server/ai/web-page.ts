import 'server-only';
import { htmlToText } from '@/shared/server/html-text';
import { HttpError } from '@/shared/server/http-error';
import { fetchPublicUrl, readTextLimited } from '@/shared/server/public-fetch';

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_TEXT_LENGTH = 20_000;
// An <article>/<main> block shorter than this is probably not the real content.
const MIN_ARTICLE_LENGTH = 500;
const MAX_TITLE_LENGTH = 300;

export interface WebPage {
  url: string;
  title: string | null;
  text: string;
}

/** From the first `<tag` to its first or last `</tag>`. Looks once, so an unclosed tag costs nothing. */
function firstBlock(html: string, tag: string, end: 'first' | 'last'): string | null {
  const start = html.search(new RegExp(`<${tag}\\b`, 'i'));
  if (start < 0) return null;
  const closes = [...html.slice(start).matchAll(new RegExp(`</${tag}>`, 'gi'))];
  const close = end === 'first' ? closes[0] : closes.at(-1);
  return close ? html.slice(start, start + close.index + close[0].length) : null;
}

function extractText(html: string): string {
  for (const tag of ['article', 'main']) {
    const block = firstBlock(html, tag, 'first');
    const text = block ? htmlToText(block) : '';
    if (text.length >= MIN_ARTICLE_LENGTH) {
      return text;
    }
  }
  return htmlToText(firstBlock(html, 'body', 'last') ?? html);
}

// Loads a public web page. `text` is empty when the page has nothing readable (built by scripts).
export async function loadWebPage(url: string): Promise<WebPage & { html: string }> {
  const { url: finalUrl, response } = await fetchPublicUrl(url, {
    headers: { Accept: 'text/html,text/plain;q=0.9' },
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new HttpError(400, `The page answered with status ${response.status}`);
  }

  const contentType = response.headers.get('content-type') ?? '';
  if (!/text\/html|text\/plain|application\/xhtml\+xml/i.test(contentType)) {
    await response.body?.cancel();
    throw new HttpError(400, 'The link is not a web page');
  }

  const raw = await readTextLimited(response, MAX_BYTES);
  const isHtml = !/text\/plain/i.test(contentType);
  const title = isHtml ? htmlToText(firstBlock(raw, 'title', 'first') ?? '') : '';
  const text = (isHtml ? extractText(raw) : raw.trim()).slice(0, MAX_TEXT_LENGTH);

  return {
    url: finalUrl.toString(),
    title: title.replace(/\s+/g, ' ').slice(0, MAX_TITLE_LENGTH).trim() || null,
    text,
    html: isHtml ? raw : '',
  };
}

// A public web page as readable text for the AI.
export async function fetchWebPage(url: string): Promise<WebPage> {
  const { url: finalUrl, title, text } = await loadWebPage(url);
  if (!text) {
    throw new HttpError(400, 'No readable text was found on the page');
  }
  return { url: finalUrl, title, text };
}

import 'server-only';
import { decodeEntities, htmlToText } from '@/shared/server/html-text';
import { HttpError } from '@/shared/server/http-error';
import { fetchPublicUrl, readTextLimited } from '@/shared/server/public-fetch';

/** Google Trends' own public RSS export ("Trending now", Export > RSS feed), for India. */
export const GOOGLE_TRENDS_FEED = 'https://trends.google.com/trending/rss?geo=IN';

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_ITEMS = 100;
/** One search with its news links is a few kB. */
const MAX_ITEM_LENGTH = 50_000;

export interface GoogleSearch {
  title: string;
  /** Page of this search on Google Trends. */
  link: string;
  date: Date | null;
  /** As Google writes it: "2000+". */
  traffic: string | null;
  /** Headline of the first news story Google puts next to it. */
  headline: string | null;
}

interface Block {
  text: string;
  end: number;
}

/**
 * The next <name>...</name> from `from`, with or without a namespace. The prefix of the "ht:" tags
 * is only a convention, so it is not relied on. Every search goes forward once.
 */
function nextBlock(xml: string, name: string, from: number): Block | null {
  const open = new RegExp(`<(?:[\\w-]+:)?${name}(?=[\\s/>])[^<>]*>`, 'gi');
  open.lastIndex = from;
  const start = open.exec(xml);
  if (!start) return null;
  if (start[0].endsWith('/>')) return { text: '', end: open.lastIndex };
  const close = new RegExp(`</(?:[\\w-]+:)?${name}\\s*>`, 'gi');
  close.lastIndex = open.lastIndex;
  const end = close.exec(xml);
  if (!end) return null;
  return { text: xml.slice(open.lastIndex, end.index), end: close.lastIndex };
}

function readText(xml: string, name: string): string | null {
  const block = nextBlock(xml, name, 0);
  if (!block) return null;
  const raw = block.text.replaceAll('<![CDATA[', '').replaceAll(']]>', '');
  return htmlToText(decodeEntities(raw)).replace(/\s+/g, ' ').trim() || null;
}

/** The feed gives every search the same link (the feed itself), so the page of the search is used. */
function searchPage(title: string): string {
  return `https://trends.google.com/trends/explore?${new URLSearchParams({ q: title, geo: 'IN' })}`;
}

function readDate(text: string | null): Date | null {
  const date = text ? new Date(text) : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
}

function parseSearch(item: string): GoogleSearch | null {
  // The news stories have titles of their own, so the search is read from the part before them.
  const news = nextBlock(item, 'news_item', 0);
  const newsStart = item.search(/<(?:[\w-]+:)?news_item[\s>]/i);
  const own = newsStart >= 0 ? item.slice(0, newsStart) + (news ? item.slice(news.end) : '') : item;
  const title = readText(own, 'title');
  if (!title) return null;
  return {
    title,
    link: searchPage(title),
    date: readDate(readText(own, 'pubDate')),
    traffic: readText(own, 'approx_traffic'),
    headline: news ? readText(news.text, 'news_item_title') : null,
  };
}

/** Tolerant: missing tags become null and a broken item is skipped. Not a feed at all: an error. */
export function parseGoogleTrends(xml: string): GoogleSearch[] {
  if (!/<(?:rss|channel)[\s>]/i.test(xml.slice(0, 5000))) {
    throw new HttpError(502, 'Google did not answer with the list of searches');
  }
  const searches = new Map<string, GoogleSearch>();
  let from = 0;
  for (let count = 0; count < MAX_ITEMS; count++) {
    const block = nextBlock(xml, 'item', from);
    if (!block) break;
    from = block.end;
    const search = parseSearch(block.text.slice(0, MAX_ITEM_LENGTH));
    const key = search?.title.toLowerCase();
    if (search && key && !searches.has(key)) searches.set(key, search);
  }
  if (searches.size === 0) throw new HttpError(502, 'The list of Google searches was empty');
  return [...searches.values()];
}

export async function fetchGoogleTrends(): Promise<GoogleSearch[]> {
  const { response } = await fetchPublicUrl(GOOGLE_TRENDS_FEED, {
    headers: { Accept: 'application/rss+xml, application/xml, text/xml' },
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new HttpError(502, `Google answered with status ${response.status}`);
  }
  return parseGoogleTrends(await readTextLimited(response, MAX_BYTES));
}

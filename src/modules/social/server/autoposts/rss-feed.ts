import 'server-only';
import { decodeEntities, htmlToText } from '@/shared/server/html-text';
import { HttpError } from '@/shared/server/http-error';
import { fetchPublicUrl, readTextLimited } from '@/shared/server/public-fetch';

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_DESCRIPTION_LENGTH = 2000;

export interface FeedItem {
  title: string;
  url: string;
  description: string;
  /** Null when the feed gives none. */
  date?: Date | null;
}

export interface Feed {
  title: string | null;
  /** Newest first, as feeds list them. */
  items: FeedItem[];
}

// Everything here goes through the text once. A lazy regex starts over at every tag that is never
// closed, and a feed of 5 MB made of those would hold up the whole server.

function unwrapCdata(value: string): string {
  const [first, ...rest] = value.split('<![CDATA[');
  return first + rest.map((part) => part.replace(']]>', '')).join('');
}

// Text of the first <tag> in `xml`; namespaced tags like "content:encoded" work too.
function readTag(xml: string, tag: string): string | null {
  const open = new RegExp(`<${tag}(?:\\s[^<>]*)?>`, 'i').exec(xml);
  if (!open) return null;
  const start = open.index + open[0].length;
  const length = xml.slice(start).search(new RegExp(`</${tag}>`, 'i'));
  return length < 0 ? null : unwrapCdata(xml.slice(start, start + length)).trim();
}

// The <item> (RSS) and <entry> (Atom) blocks.
function readBlocks(xml: string): string[] {
  const blocks: string[] = [];
  const open = /<(item|entry)\b/gi;
  for (let start = open.exec(xml); start; start = open.exec(xml)) {
    const close = new RegExp(`</${start[1]}>`, 'gi');
    close.lastIndex = open.lastIndex;
    if (!close.test(xml)) break;
    blocks.push(xml.slice(start.index, close.lastIndex));
    open.lastIndex = close.lastIndex;
  }
  return blocks;
}

function readAttribute(tag: string, name: string): string | null {
  return tag.match(new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, 'i'))?.[1] ?? null;
}

// RSS uses <link>url</link>; Atom uses <link href="url"/>, preferring rel="alternate".
function readLink(item: string): string | null {
  const text = readTag(item, 'link');
  if (text) {
    return decodeEntities(text);
  }
  const links = item.match(/<link\b[^<>]*>/gi) ?? [];
  const alternate =
    links.find((link) => (readAttribute(link, 'rel') ?? 'alternate') === 'alternate') ?? links[0];
  const href = alternate ? readAttribute(alternate, 'href') : null;
  return href ? decodeEntities(href) : null;
}

function toText(value: string | null): string {
  return value ? htmlToText(decodeEntities(value)).replace(/\s+/g, ' ').trim() : '';
}

function readDate(item: string): Date | null {
  const text = ['pubDate', 'published', 'updated', 'dc:date']
    .map((tag) => readTag(item, tag))
    .find(Boolean);
  const date = text ? new Date(text) : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
}

function parseItem(item: string, baseUrl: URL): FeedItem | null {
  const link = readLink(item);
  if (!link) {
    return null;
  }

  let url: string;
  try {
    url = new URL(link, baseUrl).toString();
  } catch {
    return null;
  }

  const description = toText(
    readTag(item, 'description') ??
      readTag(item, 'summary') ??
      readTag(item, 'content:encoded') ??
      readTag(item, 'content')
  );

  return {
    title: toText(readTag(item, 'title')) || url,
    url,
    description: description.slice(0, MAX_DESCRIPTION_LENGTH),
    date: readDate(item),
  };
}

export function parseFeed(xml: string, baseUrl: URL): Feed {
  const blocks = readBlocks(xml);
  if (blocks.length === 0 && !/<(rss|feed|rdf:RDF)\b/i.test(xml)) {
    throw new HttpError(400, 'The link is not an RSS or Atom feed');
  }

  const header = xml.split(/<item\b|<entry\b/i)[0];
  return {
    title: toText(readTag(header, 'title')) || null,
    items: blocks.flatMap((block) => parseItem(block, baseUrl) ?? []),
  };
}

export async function fetchFeed(url: string): Promise<Feed> {
  const { url: finalUrl, response } = await fetchPublicUrl(url, {
    headers: { Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml' },
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new HttpError(400, `The feed answered with status ${response.status}`);
  }
  return parseFeed(await readTextLimited(response, MAX_BYTES), finalUrl);
}

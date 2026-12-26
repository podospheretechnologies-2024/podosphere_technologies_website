import 'server-only';
import { decodeEntities } from '@/shared/server/html-text';

/** Reads links, colours and logos out of raw HTML and CSS. Pure: no network, no AI. */

export interface FoundColour {
  hex: string;
  /** Where it was found, for the AI: "theme colour", "--color-primary", "used 14 times". */
  from: string;
}

export interface FoundLogo {
  url: string;
  from: string;
}

const MAX_COLOURS = 12;
const MAX_LOGOS = 5;
const MAX_BLOCKS = 3000;

// Pages of these hosts belong to different owners, so their name has one more part.
const SHARED_HOSTS = new Set([
  'myshopify.com',
  'wixsite.com',
  'wordpress.com',
  'blogspot.com',
  'webflow.io',
  'github.io',
  'netlify.app',
  'vercel.app',
  'web.app',
]);
const SECOND_LEVEL = new Set(['co', 'com', 'net', 'org', 'gov', 'edu', 'ac', 'firm', 'gen', 'ind']);

/** "www.shop.example.co.in" gives "example.co.in": the part one owner registers. */
export function registrableHost(hostname: string): string {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  if (/^[\d.]+$/.test(host) || host.includes(':')) return host;
  const labels = host.split('.');
  const last = labels.at(-1) ?? '';
  const secondLevel = last.length === 2 && SECOND_LEVEL.has(labels.at(-2) ?? '');
  const keep = secondLevel || SHARED_HOSTS.has(labels.slice(-2).join('.')) ? 3 : 2;
  return labels.slice(-keep).join('.');
}

export function sameSite(a: string, b: string): boolean {
  return registrableHost(new URL(a).hostname) === registrableHost(new URL(b).hostname);
}

// The HTML comes from strangers and can be 2 MB. Patterns are bounded and never look past the next
// "<", and blocks move forward only, so a broken page cannot keep the server busy.
function openTags(html: string, tag: string): string[] {
  return [...html.matchAll(new RegExp(`<${tag}\\b([^<>]{0,2000})>`, 'gi'))].map((match) => match[1]);
}

function blocks(html: string, tag: string): { attributes: string; body: string }[] {
  const open = new RegExp(`<${tag}\\b([^<>]{0,2000})>`, 'gi');
  const close = new RegExp(`</${tag}\\s{0,10}>`, 'gi');
  const found: { attributes: string; body: string }[] = [];
  for (let start = open.exec(html); start && found.length < MAX_BLOCKS; start = open.exec(html)) {
    close.lastIndex = open.lastIndex;
    const end = close.exec(html);
    if (!end) break;
    found.push({ attributes: start[1], body: html.slice(open.lastIndex, end.index) });
    open.lastIndex = close.lastIndex;
  }
  return found;
}

function attribute(attributes: string, name: string): string {
  const match = attributes.match(
    new RegExp(`(?:^|[\\s"'])${name}\\s{0,5}=\\s{0,5}(?:"([^"]*)"|'([^']*)'|([^\\s"']+))`, 'i')
  );
  return decodeEntities(match?.[1] ?? match?.[2] ?? match?.[3] ?? '').trim();
}

function webUrl(value: string, base: string): string | null {
  if (!value) return null;
  try {
    const url = new URL(value, base);
    const isWeb = url.protocol === 'http:' || url.protocol === 'https:';
    return isWeb && !url.username && !url.password ? url.toString() : null;
  } catch {
    return null;
  }
}

/** What the extra pages are for, most useful first. */
const PAGE_TOPICS = [
  /about|our-story|who-we-are/,
  /service|solution|what-we-do/,
  /pricing|plans|packages/,
  /product|shop/,
  /faq|frequently-asked/,
  /contact/,
  /collection|categor/,
];
const NOT_A_PAGE = /\.(pdf|jpe?g|png|gif|webp|svg|zip|docx?|xlsx?|mp4|css|js|xml|json)$/i;
const NOT_USEFUL = /\/(cart|checkout|account|login|signin|register|search|wp-admin|wp-json)(\/|$)/i;

/** Up to `limit` pages of the same site worth reading: one per topic first, short paths first. */
export function pickPages(html: string, homeUrl: string, limit: number): string[] {
  const home = new URL(homeUrl);
  const byTopic: string[][] = PAGE_TOPICS.map(() => []);
  const seen = new Set([`${home.host}${home.pathname}`.replace(/\/$/, '')]);

  for (const link of blocks(html, 'a')) {
    const href = webUrl(attribute(link.attributes, 'href'), homeUrl);
    if (!href || !sameSite(href, homeUrl)) continue;
    const url = new URL(href);
    url.hash = '';
    url.search = '';
    const key = `${url.host}${url.pathname}`.replace(/\/$/, '');
    if (seen.has(key) || NOT_A_PAGE.test(url.pathname) || NOT_USEFUL.test(url.pathname)) continue;

    const label = link.body.slice(0, 300).replace(/<[^>]*>/g, ' ').trim().toLowerCase();
    const path = url.pathname.toLowerCase();
    let topic = PAGE_TOPICS.findIndex((pattern) => pattern.test(path));
    // The words on the link count only when they are a menu item, not a sentence or a headline.
    if (topic < 0 && label.length <= 30) topic = PAGE_TOPICS.findIndex((pattern) => pattern.test(label));
    if (topic < 0) continue;
    seen.add(key);
    byTopic[topic].push(url.toString());
  }

  const depth = (url: string) => new URL(url).pathname.split('/').filter(Boolean).length;
  for (const urls of byTopic) urls.sort((a, b) => depth(a) - depth(b) || a.length - b.length);

  const picked: string[] = [];
  const most = Math.max(...byTopic.map((urls) => urls.length));
  for (let round = 0; round < most; round += 1) {
    for (const urls of byTopic) {
      if (urls[round] && picked.length < limit) picked.push(urls[round]);
    }
  }
  return picked;
}

/** Style sheets of the site itself; shared libraries on other hosts say nothing about the brand. */
export function styleSheetUrls(html: string, pageUrl: string, limit: number): string[] {
  const urls = openTags(html, 'link')
    .filter((tag) => /\bstylesheet\b/i.test(attribute(tag, 'rel')))
    .flatMap((tag) => webUrl(attribute(tag, 'href'), pageUrl) ?? [])
    .filter((url) => sameSite(url, pageUrl));
  return [...new Set(urls)].slice(0, limit);
}

function toHex(channels: number[]): string | null {
  if (channels.length !== 3 || channels.some((value) => !(value >= 0 && value <= 255))) return null;
  return `#${channels.map((value) => Math.round(value).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}

/** "#abc", "#aabbcc", "rgb(1, 2, 3)" and the bare "1, 2, 3" that Shopify themes use. */
export function parseColour(value: string): string | null {
  const text = value.trim();
  const short = text.match(/^#([\da-f])([\da-f])([\da-f])$/i);
  if (short) return `#${short.slice(1).map((digit) => digit + digit).join('')}`.toUpperCase();
  if (/^#[\da-f]{6}$/i.test(text)) return text.toUpperCase();
  const channels = text.match(/^(?:rgba?\()?\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})\s*(?:[,/][^)]*)?\)?$/i);
  return channels ? toHex(channels.slice(1, 4).map(Number)) : null;
}

/** Greys, black and white are on every site, so they say nothing about the brand. */
function isNeutral(hex: string): boolean {
  const channels = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
  return Math.max(...channels) - Math.min(...channels) < 28;
}

const BRAND_PROPERTY = /primary|accent|brand|theme|secondary|button|highlight|main/i;
// The palette WordPress puts on every site, used or not.
const PRESET_PROPERTY = /^wp--preset/i;

/** Colours of the site, the surest first: theme colour, named CSS properties, then the most used. */
export function findColours(html: string, styleSheets: string[]): FoundColour[] {
  const css = [...blocks(html, 'style').map((block) => block.body), ...styleSheets].join('\n');
  const found = new Map<string, string>();
  const add = (hex: string | null, from: string) => {
    if (hex && !found.has(hex)) found.set(hex, from);
  };

  for (const tag of openTags(html, 'meta')) {
    if (attribute(tag, 'name').toLowerCase() === 'theme-color') {
      const hex = parseColour(attribute(tag, 'content'));
      if (hex !== '#FFFFFF') add(hex, 'theme colour');
    }
  }
  for (const [, name, value] of css.matchAll(/--([\w-]{1,60})\s{0,5}:\s{0,5}([^;{}<>]{1,60})/g)) {
    if (!BRAND_PROPERTY.test(name) || PRESET_PROPERTY.test(name)) continue;
    const hex = parseColour(value);
    if (hex !== '#FFFFFF') add(hex, `--${name}`);
  }

  const uses = new Map<string, number>();
  // "&#169;" is a character, not a colour.
  for (const [value] of `${html}\n${styleSheets.join('\n')}`.matchAll(/(?<![&\w])#(?:[\da-f]{6}|[\da-f]{3})(?![\w-])/gi)) {
    const hex = parseColour(value);
    if (hex && !isNeutral(hex)) uses.set(hex, (uses.get(hex) ?? 0) + 1);
  }
  for (const [hex, count] of [...uses].sort((a, b) => b[1] - a[1])) {
    if (count > 1) add(hex, `used ${count} times`);
  }
  return [...found].slice(0, MAX_COLOURS).map(([hex, from]) => ({ hex, from }));
}

/** Every `logo` in a JSON-LD tree, as a text or as an ImageObject. */
function jsonLdLogos(node: unknown, depth = 0): string[] {
  if (typeof node !== 'object' || node === null || depth > 8) return [];
  if (Array.isArray(node)) return node.flatMap((item) => jsonLdLogos(item, depth + 1));
  return Object.entries(node).flatMap(([key, value]) => {
    if (key !== 'logo') return jsonLdLogos(value, depth + 1);
    const logos = (Array.isArray(value) ? value : [value]) as unknown[];
    return logos.flatMap((logo) => {
      if (typeof logo === 'string') return [logo];
      const image = (logo ?? {}) as { url?: unknown; contentUrl?: unknown };
      return [image.url, image.contentUrl].filter((url): url is string => typeof url === 'string').slice(0, 1);
    });
  });
}

/** Logo candidates, the surest first: structured data, share image, site icon. */
export function findLogos(html: string, pageUrl: string): FoundLogo[] {
  const candidates: { value: string; from: string }[] = [];
  for (const block of blocks(html, 'script')) {
    if (!/ld\+json/i.test(attribute(block.attributes, 'type'))) continue;
    try {
      const logos = jsonLdLogos(JSON.parse(block.body));
      candidates.push(...logos.map((value) => ({ value, from: "logo in the site's data" })));
    } catch {
      // Broken structured data is common; the other sources still count.
    }
  }
  for (const tag of openTags(html, 'meta')) {
    if (/^og:image(:url)?$/i.test(attribute(tag, 'property') || attribute(tag, 'name'))) {
      candidates.push({ value: attribute(tag, 'content'), from: 'share image' });
    }
  }
  const icons = openTags(html, 'link').filter((tag) => /icon/i.test(attribute(tag, 'rel')));
  // Apple icons are large and square; a favicon is often 16 pixels.
  icons.sort((a, b) => Number(/apple/i.test(attribute(b, 'rel'))) - Number(/apple/i.test(attribute(a, 'rel'))));
  candidates.push(...icons.map((tag) => ({ value: attribute(tag, 'href'), from: 'site icon' })));

  const logos = new Map<string, string>();
  for (const { value, from } of candidates) {
    const url = webUrl(value, pageUrl);
    if (url && url.length <= 2048 && !logos.has(url)) logos.set(url, from);
  }
  return [...logos].slice(0, MAX_LOGOS).map(([url, from]) => ({ url, from }));
}

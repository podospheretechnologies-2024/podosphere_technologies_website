import 'server-only';
import { decodeEntities, dropBetween } from '@/shared/server/html-text';

/** Reads links, colours and logos out of raw HTML and CSS. Pure: no network, no AI. */

export interface FoundColour {
  hex: string;
  /** Where it was found, for the AI: "theme colour", "--color-primary", "used 14 times". */
  from: string;
}

export interface FoundLogo {
  url: string;
  from: string;
  /** Only a logo when it is no wider than this: the page gives a weak hint. */
  maxWidth?: number;
  /** Counts only when no logo of the site's data or header could be loaded. */
  fallback?: true;
}

/** What the site calls itself in its own code. A hint for the AI, never a value by itself. */
export interface FoundName {
  name: string;
  from: string;
}

const MAX_COLOURS = 12;
// Every candidate is a request, and one long list must not push out the other sources.
const MAX_LOGOS = 6;
const MAX_LOGOS_PER_SOURCE = 2;
const LOGO_MAX_WIDTH = 500;
const NAME_MAX_LENGTH = 100;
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

interface Block {
  attributes: string;
  body: string;
  /** Where the body starts in the page. */
  start: number;
}

function blocks(html: string, tag: string): Block[] {
  const open = new RegExp(`<${tag}\\b([^<>]{0,2000})>`, 'gi');
  const close = new RegExp(`</${tag}\\s{0,10}>`, 'gi');
  const found: Block[] = [];
  for (let start = open.exec(html); start && found.length < MAX_BLOCKS; start = open.exec(html)) {
    close.lastIndex = open.lastIndex;
    const end = close.exec(html);
    if (!end) break;
    found.push({ attributes: start[1], body: html.slice(open.lastIndex, end.index), start: open.lastIndex });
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

export function toHex(channels: number[]): string | null {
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

function channelsOf(hex: string): number[] {
  return [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
}

// Adapted from OpenBrand (MIT), areColorsSimilar; see THIRD_PARTY_NOTICES.md.
export function areSimilar(a: string, b: string, distance: number): boolean {
  const other = channelsOf(b);
  return Math.hypot(...channelsOf(a).map((value, index) => value - other[index])) < distance;
}

/** Greys, black and white are on every site, so they say nothing about the brand. */
export function isNeutral(hex: string): boolean {
  const channels = channelsOf(hex);
  return Math.max(...channels) - Math.min(...channels) < 28;
}

const THEME_COLOUR = 'theme colour';
/** A logo picture gives almost the colour of the style sheet; closer than this it is the same one. */
const SAME_COLOUR_DISTANCE = 25;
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
      if (hex !== '#FFFFFF') add(hex, THEME_COLOUR);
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

/**
 * Puts more colours right after the theme colour. One the site already has keeps its exact value and
 * moves up, because two places agree on it.
 */
export function addColours(site: FoundColour[], more: FoundColour[]): FoundColour[] {
  const rest = [...site];
  const added = more.map((colour) => {
    const at = rest.findIndex(({ hex }) => areSimilar(hex, colour.hex, SAME_COLOUR_DISTANCE));
    if (at < 0) return colour;
    const [same] = rest.splice(at, 1);
    return { hex: same.hex, from: `${same.from}, also ${colour.from}` };
  });
  const isTheme = ({ from }: FoundColour) => from.startsWith(THEME_COLOUR);
  return [...rest.filter(isTheme), ...added, ...rest.filter((colour) => !isTheme(colour))].slice(0, MAX_COLOURS);
}

export function manifestUrl(html: string, pageUrl: string): string | null {
  const tag = openTags(html, 'link').find((link) => /^manifest$/i.test(attribute(link, 'rel')));
  return tag ? webUrl(attribute(tag, 'href'), pageUrl) : null;
}

/** Below these the data describes another company. */
const OTHER_COMPANY =
  /^(?:sponsor|funder|memberOf|affiliation|review|itemReviewed|worksFor|hiringOrganization|provider|subjectOf|acceptedPaymentMethod)$/;

/** Every `logo` of the site in a JSON-LD tree, as a text or as an ImageObject. */
function jsonLdLogos(node: unknown, depth = 0): string[] {
  if (typeof node !== 'object' || node === null || depth > 8) return [];
  if (Array.isArray(node)) return node.flatMap((item) => jsonLdLogos(item, depth + 1));
  return Object.entries(node).flatMap(([key, value]) => {
    if (OTHER_COMPANY.test(key)) return [];
    if (key !== 'logo') return jsonLdLogos(value, depth + 1);
    const logos = (Array.isArray(value) ? value : [value]) as unknown[];
    return logos.flatMap((logo) => {
      if (typeof logo === 'string') return [logo];
      const image = (logo ?? {}) as { url?: unknown; contentUrl?: unknown };
      return [image.url, image.contentUrl].filter((url): url is string => typeof url === 'string').slice(0, 1);
    });
  });
}

interface PageImage {
  url: string;
  alt: string;
  place: 'header' | 'footer' | 'body';
  saysLogo: boolean;
  namesSite: boolean;
}

// Not "logout", "logon" or "catalogo".
const SAYS_LOGO = /(?<!cata)logo(?!ut|n(?![a-z]))/i;
// Logos of others that sites show: who they work with, how to pay, where to follow them.
const OTHERS_LOGO =
  /(?<![a-z])(?:partners?|clients?|sponsors?|customers?|payments?|awards?|certified|iso|visa|master-?card|rupay|amex|american-express|paypal|paytm|phonepe|razorpay|stripe|upi|bhim|g-?pay|google-?pay|apple-?pay|google-?play|app-?store|trustpilot|facebook|instagram|whatsapp|youtube|linkedin|twitter|pinterest)(?![a-z])/i;
const OTHERS_FOLDER = /\/(?:partners|clients|sponsors|customers|payments?|brands)\//i;

function lettersOnly(text: string): string {
  return text.toLowerCase().replace(/[^a-z\d]+/g, '');
}

/** The picture of an <img>, also when a script loads it later. "{width}" is a pattern, not an address. */
function imageUrl(attributes: string, pageUrl: string): string | null {
  for (const name of ['src', 'data-src', 'data-lazy-src']) {
    const value = attribute(attributes, name);
    const url = value.includes('{') ? null : webUrl(value, pageUrl);
    if (url) return url;
  }
  return null;
}

// Adapted from OpenBrand (MIT), extractImages; see THIRD_PARTY_NOTICES.md.
function pageImages(html: string, pageUrl: string): PageImage[] {
  // An old logo is often left in a comment.
  const shown = dropBetween(html, /<!--|<(script|style|template)\b/gi, ([, tag]) => (tag ? `</${tag}>` : '-->'));
  const places = (tag: string) => blocks(shown, tag);
  const [footers, headers] = [places('footer'), [...places('header'), ...places('nav')]];
  const isIn = (areas: Block[], at: number) =>
    areas.some(({ start, body }) => at >= start && at < start + body.length);
  // A <header> of an article is not the header of the page.
  const articles = places('article');
  const siteName = lettersOnly(registrableHost(new URL(pageUrl).hostname).split('.')[0]);
  // "one" is also in "phone", so a short name counts only as a word.
  const shortName = new RegExp(`(?<![a-z\\d])${siteName}(?:logo)?(?![a-z\\d])`, 'i');
  const isSiteIn = (text: string) =>
    siteName.length > 4 ? lettersOnly(text).includes(siteName) : siteName.length > 2 && shortName.test(text);

  const images: PageImage[] = [];
  const tags = /<img(?=[\s/])([^<>]{0,2000})>/gi;
  for (let tag = tags.exec(shown), count = 0; tag && count < MAX_BLOCKS; tag = tags.exec(shown), count += 1) {
    const url = imageUrl(tag[1], pageUrl);
    if (!url) continue;
    const alt = attribute(tag[1], 'alt');
    // Only the path: the host name is in the address of every picture of the site.
    const { pathname } = new URL(url);
    const fileName = pathname.slice(pathname.lastIndexOf('/'));
    const labels = `${alt} ${attribute(tag[1], 'class')} ${attribute(tag[1], 'id')}`;
    const isInHeader = isIn(headers, tag.index) && !isIn(articles, tag.index);
    const place = isIn(footers, tag.index) ? 'footer' : isInHeader ? 'header' : 'body';
    const namesSite = isSiteIn(`${fileName} ${alt}`);
    const other = OTHERS_LOGO.exec(`${fileName} ${labels}`.replaceAll('_', '-'))?.[0];
    const isOthers = OTHERS_FOLDER.test(pathname) || (other && !siteName.includes(lettersOnly(other)));
    // "Acme, ISO certified" in the header is still the site's own.
    if (isOthers && !(place === 'header' && namesSite)) continue;
    images.push({ url, alt, place, saysLogo: SAYS_LOGO.test(`${pathname} ${labels}`), namesSite });
  }
  return images;
}

/** <img> logos: from the header or menu, and those elsewhere that name both "logo" and the site. */
// Adapted from OpenBrand (MIT), extractImages; see THIRD_PARTY_NOTICES.md.
function pageLogos(images: PageImage[]): { header: FoundLogo[]; elsewhere: FoundLogo[] } {
  const sureness = (image: PageImage) => Number(image.saysLogo) * 2 + Number(image.namesSite);
  const header = images
    .filter((image) => image.place === 'header' && sureness(image) > 0)
    .sort((a, b) => sureness(b) - sureness(a))
    .map(({ url, saysLogo }) => ({
      url,
      from: 'logo in the page header',
      // A file called logo may be large; one that only names the site is often a banner.
      ...(saysLogo ? {} : { maxWidth: LOGO_MAX_WIDTH }),
    }));
  const elsewhere = images
    .filter((image) => image.place !== 'header' && image.saysLogo && image.namesSite)
    .map(({ url, place }) => ({
      url,
      from: place === 'footer' ? 'logo in the page footer' : 'logo on the page',
      maxWidth: LOGO_MAX_WIDTH,
      fallback: true as const,
    }));
  return { header, elsewhere };
}

function metaContent(html: string, name: RegExp): string {
  const tag = openTags(html, 'meta').find((meta) =>
    name.test(attribute(meta, 'property') || attribute(meta, 'name'))
  );
  return tag ? attribute(tag, 'content') : '';
}

// Adapted from OpenBrand (MIT), extractBrandName; see THIRD_PARTY_NOTICES.md. Without its guesses from
// the title and the domain: the AI reads the title itself, and the shortest part of it is often "Home".
export function findName(html: string, pageUrl: string): FoundName | null {
  const tidy = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, NAME_MAX_LENGTH);
  const siteName = tidy(metaContent(html, /^og:site_name$/i));
  if (siteName) return { name: siteName, from: 'site name tag' };
  const appName = tidy(metaContent(html, /^application-name$/i));
  if (appName) return { name: appName, from: 'app name tag' };
  const logo = pageImages(html, pageUrl).find((image) => image.place === 'header' && image.saysLogo);
  const alt = tidy((logo?.alt ?? '').replace(/\b(?:logo|icon|image|img)\b/gi, ' '));
  return alt ? { name: alt, from: 'text of the header logo' } : null;
}

/** Logo candidates, the surest first: structured data, header, footer or body, share image, site icon. */
export function findLogos(html: string, pageUrl: string): FoundLogo[] {
  const logos = new Map<string, FoundLogo>();
  const take = (found: FoundLogo[], limit: number) => {
    const most = Math.min(MAX_LOGOS, logos.size + limit);
    for (const { url: value, ...logo } of found) {
      if (logos.size >= most) return;
      const url = webUrl(value, pageUrl);
      if (url && url.length <= 2048 && !logos.has(url)) logos.set(url, { url, ...logo });
    }
  };

  const data = blocks(html, 'script').flatMap((block) => {
    if (!/ld\+json/i.test(attribute(block.attributes, 'type'))) return [];
    try {
      return jsonLdLogos(JSON.parse(block.body)).map((url) => ({ url, from: "logo in the site's data" }));
    } catch {
      return []; // Broken structured data is common; the other sources still count.
    }
  });
  take(data, MAX_LOGOS_PER_SOURCE);
  const { header, elsewhere } = pageLogos(pageImages(html, pageUrl));
  take(header, MAX_LOGOS_PER_SOURCE);
  // An address in the page can be dead, so these are tried too while there are few others.
  if (logos.size <= 2) take(elsewhere, 1);

  const shareImages = openTags(html, 'meta')
    .filter((tag) => /^og:image(:url)?$/i.test(attribute(tag, 'property') || attribute(tag, 'name')))
    .map((tag) => ({ url: attribute(tag, 'content'), from: 'share image' }));
  // More share images are photos of the page.
  take(shareImages, 1);
  const icons = openTags(html, 'link').filter((tag) => /icon/i.test(attribute(tag, 'rel')));
  // Apple icons are large and square; a favicon is often 16 pixels.
  icons.sort((a, b) => Number(/apple/i.test(attribute(b, 'rel'))) - Number(/apple/i.test(attribute(a, 'rel'))));
  take(
    icons.map((tag) => ({ url: attribute(tag, 'href'), from: 'site icon' })),
    MAX_LOGOS_PER_SOURCE
  );
  return [...logos.values()];
}

import { baseProvider } from '../../config/channel-traits';
import type { SaleMatch } from '../../types/post-sales';

/** Which post an order counts for. Pure: everything it needs to know is handed in. */

export const TRACK_KEY_PREFIX = 'pp-';
/** Carries the key when the address already had a utm_content of its own. */
export const TRACK_KEY_PARAM = 'pp';
const TRACK_KEY = /^[0-9a-z]{12}$/;

export interface OrderVisit {
  source: string | null;
  sourceType: string | null;
  utmParameters: {
    source: string | null;
    medium: string | null;
    campaign: string | null;
    term: string | null;
    content: string | null;
  } | null;
  /** Only read here to find the key. Never saved or logged. */
  landingPage: string | null;
}

export interface OrderToMatch {
  createdAt: string;
  discountCodes: readonly string[];
  /** Null when Shopify did not say, or was not allowed to. */
  journey: {
    ready: boolean;
    firstVisit: OrderVisit | null;
    lastVisit: OrderVisit | null;
  } | null;
}

export interface CodeOfPost {
  id: string;
  code: string;
  postGroup: string;
  /** When the post went out; a code says nothing about orders before that. */
  publishedAt: Date;
}

export interface LinkOfPost {
  id: string;
  postGroup: string;
  integrationId: string | null;
  /** Base provider of the link's channel. */
  provider: string | null;
}

/** Everything of ONE client: a key or code of somebody else is simply not in here. */
export interface MatchContext {
  /** By uppercase code. */
  codes: ReadonlyMap<string, readonly CodeOfPost[]>;
  /** By track key. */
  links: ReadonlyMap<string, LinkOfPost>;
}

export interface MatchResult {
  match: SaleMatch;
  postGroup: string | null;
  integrationId: string | null;
  shortLinkId: string | null;
  salesCodeId: string | null;
  channel: string | null;
  journeyKnown: boolean;
}

export function normalizeCode(code: string): string {
  return code.normalize('NFC').trim().toUpperCase();
}

const landingParams = ({ landingPage }: OrderVisit): URLSearchParams => {
  try {
    // Shopify may leave out the host.
    return new URL(landingPage ?? '', 'https://store.invalid').searchParams;
  } catch {
    return new URLSearchParams();
  }
};

/** The key of one of our links in this visit, or null. */
export function trackKeyOf(visit: OrderVisit | null): string | null {
  if (!visit) return null;
  const params = landingParams(visit);
  for (const content of [visit.utmParameters?.content, params.get('utm_content')]) {
    if (!content?.startsWith(TRACK_KEY_PREFIX)) continue;
    const key = content.slice(TRACK_KEY_PREFIX.length);
    if (TRACK_KEY.test(key)) return key;
  }
  const key = params.get(TRACK_KEY_PARAM);
  return key && TRACK_KEY.test(key) ? key : null;
}

/** utm_source values and Shopify's names for a source, without "www.", "m." or "l." in front. */
const SOCIAL_SOURCES: Record<string, string> = {
  facebook: 'facebook',
  'facebook.com': 'facebook',
  fb: 'facebook',
  'fb.com': 'facebook',
  'fb.me': 'facebook',
  instagram: 'instagram',
  'instagram.com': 'instagram',
  ig: 'instagram',
  insta: 'instagram',
  threads: 'threads',
  'threads.net': 'threads',
  'threads.com': 'threads',
  linkedin: 'linkedin',
  'linkedin.com': 'linkedin',
  'lnkd.in': 'linkedin',
  pinterest: 'pinterest',
  'pinterest.com': 'pinterest',
  'pin.it': 'pinterest',
  youtube: 'youtube',
  'youtube.com': 'youtube',
  'youtu.be': 'youtube',
  twitter: 'x',
  'twitter.com': 'x',
  x: 'x',
  'x.com': 'x',
  't.co': 'x',
  tiktok: 'tiktok',
  'tiktok.com': 'tiktok',
};

function socialPlatform(source: string | null | undefined): string | null {
  const name = (source ?? '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .replace(/^(www|m|l|lm|out|in)\./, '');
  const key = baseProvider(name);
  return Object.hasOwn(SOCIAL_SOURCES, key) ? SOCIAL_SOURCES[key] : null;
}

const PAID_MEDIUM = /^(cpc|cpm|ppc|ads?|display|retargeting|paid.*|.*[-_ ]paid)$/i;
const PAID_TACTICS = new Set(['AD', 'DISPLAY', 'RETARGETING']);

/** An ad brought this visit, not a post. */
function isPaid(visit: OrderVisit): boolean {
  const medium = visit.utmParameters?.medium ?? landingParams(visit).get('utm_medium') ?? '';
  return PAID_MEDIUM.test(medium.trim()) || PAID_TACTICS.has(visit.sourceType ?? '');
}

function channelOf(visit: OrderVisit): string | null {
  if (isPaid(visit)) return null;
  return socialPlatform(visit.utmParameters?.source) ?? socialPlatform(visit.source);
}

/** The latest post with this code that was out before the order. */
function codeFor(order: OrderToMatch, codes: MatchContext['codes']): CodeOfPost | null {
  const orderedAt = Date.parse(order.createdAt);
  return (
    order.discountCodes
      .flatMap((code) => codes.get(normalizeCode(code)) ?? [])
      .filter((code) => code.publishedAt.getTime() <= orderedAt)
      .sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime())[0] ?? null
  );
}

/** One answer per order, the surest first: code, last click, earlier click, channel, other. */
export function matchOrder(order: OrderToMatch, { codes, links }: MatchContext): MatchResult {
  const journey = order.journey?.ready ? order.journey : null;
  const visit = journey?.lastVisit ?? journey?.firstVisit ?? null;
  const channel = visit && channelOf(visit);
  const result = {
    postGroup: null,
    integrationId: null,
    shortLinkId: null,
    salesCodeId: null,
    channel,
    journeyKnown: Boolean(visit),
  };

  const code = codeFor(order, codes);
  if (code) return { ...result, match: 'code', postGroup: code.postGroup, salesCodeId: code.id };

  for (const [match, clicked] of [
    // With no last visit, the first one is the only one, so it was the last as well.
    ['last_click', visit],
    ['first_click', journey?.firstVisit],
  ] as const) {
    const link = links.get(trackKeyOf(clicked ?? null) ?? '');
    if (!link) continue;
    return {
      ...result,
      match,
      postGroup: link.postGroup,
      integrationId: link.integrationId,
      shortLinkId: link.id,
      channel: link.provider ?? channel,
    };
  }
  if (channel) return { ...result, match: 'channel' };
  return { ...result, match: visit ? 'other' : 'unknown' };
}

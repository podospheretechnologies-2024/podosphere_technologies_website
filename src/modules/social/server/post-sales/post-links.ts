import 'server-only';
import type { SocialShortLink } from '@/generated/prisma/client';
import { getServerEnv } from '@/shared/lib/env';
import { prisma } from '@/shared/lib/prisma';
import { HttpError } from '@/shared/server/http-error';
import { PINTEREST_LINK_MAX_LENGTH } from '../../config/channel-options';
import { baseProvider } from '../../config/channel-traits';
import {
  SHORT_LINK_CODE_BYTES,
  SHORT_LINK_DEFAULT_MEDIUM,
  SHORT_LINK_URL_MAX_LENGTH,
} from '../../config/short-links';
import { campaignSlug } from '../../lib/campaign-slug';
import type { PostLinkKind } from '../../types/post-sales';
import type { PublishItem, SocialProvider } from '../integrations/core/social-provider.interface';
import { descriptionBytes } from '../integrations/providers/google/youtube-video';
import {
  buildDestinationUrl,
  insertShortLink,
  shortLinkService,
  shortUrlFor,
} from '../short-links/short-link.service';

/**
 * Links that belong to one post, so an order can be traced back to it. When the store's switch is on,
 * links to the store in a post are swapped for the post's own while it is published. The saved post,
 * and so what the client approved, stays as it is: only the address differs in what goes out.
 */

/** The part of a post that is needed here. */
export interface LinkedPost {
  id: string;
  organizationId: string;
  customerId: string | null;
  group: string;
  integrationId: string;
  /** Set on a follow-up in a thread. */
  parentPostId?: string | null;
  integration: { providerIdentifier: string };
  customer?: { name: string } | null;
}

interface StoreHosts {
  primaryUrl: string | null;
  shopDomain: string;
}

const HAS_LINK = /https?:\/\//i;
/**
 * Two links without a space between them ("https://a.in/c,https://wa.me/911") are two. One that comes
 * after "=" or "/" is part of the address before it ("?to=https://a.in").
 */
const LINKS = /https?:\/\/(?:(?!(?<![=/])https?:\/\/)[^\s<>"])+/gi;
/** "https://a.in/https://b.in": one odd address, or two links that were typed together. */
const LINK_IN_PATH = /.\/https?:\/\//i;
/** What a sentence puts behind a link. */
const TRAILING = /[.,;:!?'*)\]}]+$/;
/** A comment takes less text than a post there, and nobody would see it fail. */
const COMMENT_MAX: Record<string, number> = { linkedin: 1250, facebook: 8000 };

/** Instagram never makes a link in a caption or comment clickable, so its text stays as it is. */
const NO_LINKS_IN_TEXT = new Set(['instagram']);
/** Pinterest may refuse a pin that goes through a short link, so it gets the full tagged address. */
const NO_SHORT_LINKS = new Set(['pinterest']);

const bareHost = (host: string) => host.toLowerCase().replace(/^www\./, '');

function parseUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

/** The address leads to this store: exactly its own host, with or without "www.". */
export function isStoreUrl(value: string, { primaryUrl, shopDomain }: StoreHosts): boolean {
  const url = parseUrl(value);
  if (!url || !/^https?:$/.test(url.protocol)) return false;
  if (url.username || url.password || url.port) return false;
  const own = [shopDomain, primaryUrl && parseUrl(primaryUrl)?.hostname];
  return own.some((host) => host && bareHost(host) === bareHost(url.hostname));
}

/** The link without what follows it, or null when it is not clear where it ends. */
function linkIn(raw: string): string | null {
  // Letters of another script may be part of the address; an emoji or "।" is not.
  const other = /[^\x21-\x7e]/u.exec(raw);
  if (other && /[\p{L}\p{M}\p{N}]/u.test(String.fromCodePoint(raw.codePointAt(other.index)!))) {
    return null;
  }
  if (LINK_IN_PATH.test(raw)) return null;
  let link = other ? raw.slice(0, other.index) : raw;
  const end = TRAILING.exec(link)?.[0] ?? '';
  link = link.slice(0, link.length - end.length);
  // "/products/set_(small)" keeps its bracket, "(https://store.com/a)" does not.
  if (end.startsWith(')') && link.split('(').length > link.split(')').length) link += ')';
  return link;
}

/** Length the way the strictest platform counts: an emoji takes as many places as its bytes. */
function textLength(text: string): number {
  return [...text].reduce(
    (sum, char) =>
      sum + (/\p{Extended_Pictographic}/u.test(char) ? Buffer.byteLength(char) : char.length),
    0
  );
}

/** The code of one of our own short links, or null. */
function shortCodeOf(value: string): string | null {
  const url = parseUrl(value);
  if (!url || url.host !== new URL(getServerEnv().APP_URL).host) return null;
  return /^\/l\/([\w-]+)\/?$/.exec(url.pathname)?.[1] ?? null;
}

type LinkSource = Pick<SocialShortLink, 'targetUrl'> &
  Partial<Pick<SocialShortLink, 'utmMedium' | 'utmCampaign' | 'utmTerm' | 'utmContent'>>;

/** The post's own link to that page; the same one again when it was made before. */
async function linkFor(
  post: LinkedPost & { customerId: string },
  kind: PostLinkKind,
  source: LinkSource
): Promise<SocialShortLink> {
  const made = await prisma.socialShortLink.findMany({
    where: {
      organizationId: post.organizationId,
      customerId: post.customerId,
      postGroup: post.group,
      integrationId: post.integrationId,
      kind,
      deletedAt: null,
    },
    orderBy: { createdAt: 'asc' },
  });
  // Compared here, because the database takes "/A" and "/a" for the same address.
  const same = made.find((link) => link.targetUrl === source.targetUrl);
  if (same) return same;
  return insertShortLink(post.organizationId, post.customerId, {
    targetUrl: source.targetUrl,
    utmSource: baseProvider(post.integration.providerIdentifier),
    utmMedium: source.utmMedium || SHORT_LINK_DEFAULT_MEDIUM,
    utmCampaign: source.utmCampaign || campaignSlug(post.customer?.name) || null,
    utmTerm: source.utmTerm ?? null,
    utmContent: source.utmContent ?? null,
    postGroup: post.group,
    integrationId: post.integrationId,
    kind,
  });
}

/** What a link in the text stands for: a page of the store, or null when it is left alone. */
async function sourceOf(
  link: string,
  post: LinkedPost & { customerId: string },
  store: StoreHosts
): Promise<LinkSource | null> {
  const code = shortCodeOf(link);
  if (!code) {
    return link.length <= SHORT_LINK_URL_MAX_LENGTH && isStoreUrl(link, store)
      ? { targetUrl: link }
      : null;
  }
  const pasted = await shortLinkService.resolveByCode(code);
  const isOurs =
    pasted?.organizationId === post.organizationId && pasted.customerId === post.customerId;
  if (!pasted || !isOurs || !isStoreUrl(pasted.targetUrl, store)) return null;
  // Put there on purpose: swapped, its orders would no longer count for the creator.
  if (pasted.kind === 'creator') return null;
  const isBound = pasted.postGroup === post.group && pasted.integrationId === post.integrationId;
  return isBound ? null : pasted;
}

async function rewriteText(
  text: string,
  post: LinkedPost & { customerId: string },
  store: StoreHosts,
  { max, sizeOf }: TextLimit
): Promise<string> {
  const found = new Map<string, LinkSource>();
  for (const [raw] of text.matchAll(LINKS)) {
    const link = linkIn(raw);
    if (!link || found.has(link)) continue;
    const source = await sourceOf(link, post, store);
    if (source) found.set(link, source);
  }
  if (found.size === 0) return text;

  const replaceLinks = (newLink: (link: string) => string | undefined) =>
    text.replace(LINKS, (raw) => {
      const link = linkIn(raw);
      const replacement = link && newLink(link);
      return replacement ? `${replacement}${raw.slice(link.length)}` : raw;
    });

  // Every code is equally long, so a text that would not fit is seen before anything is saved.
  const sample = shortUrlFor('x'.repeat(Math.ceil((SHORT_LINK_CODE_BYTES * 4) / 3)));
  const size = sizeOf(replaceLinks((link) => (found.has(link) ? sample : undefined)));
  if (size > max && size > sizeOf(text)) return text;

  const links = new Map<string, string>();
  for (const [link, source] of found) {
    links.set(link, shortUrlFor((await linkFor(post, 'post', source)).code));
  }
  return replaceLinks((link) => links.get(link));
}

/** The store when its posts get tracked links, else null. */
async function trackedStore(post: LinkedPost): Promise<StoreHosts | null> {
  if (!post.customerId) return null;
  return prisma.socialShopifyStore.findFirst({
    where: {
      organizationId: post.organizationId,
      customerId: post.customerId,
      postLinkTracking: true,
    },
    select: { primaryUrl: true, shopDomain: true },
  });
}

type Limits = Pick<SocialProvider, 'maxLength'>;

interface TextLimit {
  max: number;
  sizeOf: (text: string) => number;
}

function limitOf(provider: string, limits: Limits, isComment: boolean): TextLimit {
  const max = limits.maxLength();
  if (isComment) return { max: Math.min(max, COMMENT_MAX[provider] ?? max), sizeOf: textLength };
  return { max, sizeOf: provider === 'youtube' ? descriptionBytes : textLength };
}

/** Whatever goes wrong here, the post goes out as it was written. */
async function orAsWritten<T>(post: LinkedPost, original: T, rewrite: () => Promise<T>) {
  try {
    return await rewrite();
  } catch (error) {
    console.error(
      `[post-sales] links of post ${post.id} were left as they are:`,
      error instanceof Error ? error.message : error
    );
    return original;
  }
}

export const postLinks = {
  /** The post with its links to the store swapped for its own; unchanged with the switch off. */
  rewriteForPublish(post: LinkedPost, item: PublishItem, limits: Limits): Promise<PublishItem> {
    const provider = baseProvider(post.integration.providerIdentifier);
    const pinLink = item.options?.pinterest?.link;
    const isPin = NO_SHORT_LINKS.has(provider);
    const hasLink = isPin ? Boolean(pinLink) : HAS_LINK.test(item.content);
    if (NO_LINKS_IN_TEXT.has(provider) || !hasLink) return Promise.resolve(item);

    return orAsWritten(post, item, async () => {
      const store = await trackedStore(post);
      if (!store) return item;
      const owned = { ...post, customerId: post.customerId! };
      if (!isPin) {
        const limit = limitOf(provider, limits, Boolean(post.parentPostId));
        const content = await rewriteText(item.content, owned, store, limit);
        return content === item.content ? item : { ...item, content, writtenContent: item.content };
      }
      const source = await sourceOf(pinLink!, owned, store);
      if (!source) return item;
      const link = buildDestinationUrl(await linkFor(owned, 'post', source));
      if (link.length > PINTEREST_LINK_MAX_LENGTH) return item;
      return {
        ...item,
        options: { ...item.options, pinterest: { ...item.options!.pinterest, link } },
      };
    });
  },

  /** The same for the first comment. */
  rewriteComment(post: LinkedPost, text: string, limits: Limits): Promise<string> {
    const provider = baseProvider(post.integration.providerIdentifier);
    if (NO_LINKS_IN_TEXT.has(provider) || !HAS_LINK.test(text)) return Promise.resolve(text);
    return orAsWritten(post, text, async () => {
      const store = await trackedStore(post);
      if (!store) return text;
      const owned = { ...post, customerId: post.customerId! };
      return rewriteText(text, owned, store, limitOf(provider, limits, true));
    });
  },

  /** A link of this post for the bio or a message, to copy by hand. */
  async create(
    post: LinkedPost & { customerId: string },
    kind: 'bio' | 'dm',
    targetUrl: string | undefined
  ): Promise<SocialShortLink> {
    const store = await prisma.socialShopifyStore.findFirst({
      where: { organizationId: post.organizationId, customerId: post.customerId },
      select: { primaryUrl: true, shopDomain: true },
    });
    if (!store) throw new HttpError(400, 'Connect the Shopify store first.');
    const target = targetUrl ?? store.primaryUrl ?? `https://${store.shopDomain}`;
    if (!isStoreUrl(target, store)) {
      throw new HttpError(
        400,
        `The page must be on this client's store: ${store.primaryUrl ?? store.shopDomain}`
      );
    }
    return linkFor(post, kind, { targetUrl: target });
  },
};

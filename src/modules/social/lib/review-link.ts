/** The address where a customer writes a Google review, from a Place ID or a link of Google's. */

const PLACE_ID = /^[A-Za-z0-9_-]{20,255}$/;
const MAX_LENGTH = 512;

/**
 * Only addresses of Google that open a business. www.google.com also forwards to any website
 * (`/url?q=…`), so there only a map or a search that opens the review box is taken.
 */
const HOSTS: Record<string, (url: URL) => boolean> = {
  'g.page': (url) => url.pathname.length > 1,
  'maps.app.goo.gl': (url) => url.pathname.length > 1,
  'search.google.com': (url) =>
    url.pathname === '/local/writereview' && Boolean(url.searchParams.get('placeid')),
  'www.google.com': (url) =>
    url.pathname.startsWith('/maps/') ||
    (url.pathname === '/search' && url.hash.includes('lrd=') && !url.searchParams.has('btnI')),
};

export type ReviewLinkResult = { url: string } | { problem: string };

export function parseReviewLink(value: string): ReviewLinkResult {
  const text = value.trim();
  if (PLACE_ID.test(text)) {
    return {
      url: `https://search.google.com/local/writereview?placeid=${encodeURIComponent(text)}`,
    };
  }
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return {
      problem:
        'This is neither a Place ID nor a link. A link starts with https://, a Place ID mostly with ChIJ.',
    };
  }
  const isPlain = url.protocol === 'https:' && !url.port && !url.username && !url.password;
  if (!isPlain || !Object.hasOwn(HOSTS, url.hostname) || !HOSTS[url.hostname](url)) {
    return {
      problem:
        'Use the review link from the Google Business Profile. It starts with https://g.page, https://search.google.com/local/writereview, https://maps.app.goo.gl or https://www.google.com/maps.',
    };
  }
  if (url.href.length > MAX_LENGTH) {
    return { problem: 'This link is too long. Copy the short one under “Ask for reviews”.' };
  }
  return { url: url.href };
}

/**
 * Whether the link opens the box to write in. A Maps link, or the short g.page name of a business,
 * opens its page, and the customer goes on from there.
 */
export function opensReviewBox(link: string): boolean {
  const { hostname, pathname, hash } = new URL(link);
  if (hostname === 'search.google.com') return true;
  if (hostname === 'g.page') return /\/review\/?$/.test(pathname);
  return pathname === '/search' && hash.includes('lrd=');
}

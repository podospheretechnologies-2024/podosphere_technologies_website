import 'server-only';
import { dropBetween, htmlToText } from '@/shared/server/html-text';
import { HttpError } from '@/shared/server/http-error';
import { pickPages, sameSite } from '../ai/brand-research.site';
import { loadWebPage } from '../ai/web-page';
import { shorten } from '../ai/weekly-plan.learning';

/** Home and two pages: enough to see what a site uses, and no more load than a person clicking. */
const EXTRA_PAGES = 2;
const PAGE_TEXT_LENGTH = 3_500;
const MAX_HEADINGS = 25;
const MAX_BUTTONS = 12;
const HEADING_LENGTH = 120;
const SITE_BUDGET_MS = 45_000;

export interface SitePageRead {
  url: string;
  title: string | null;
  headings: string[];
  buttons: string[];
  text: string;
}

export interface SiteRead {
  name: string;
  url: string;
  pages: SitePageRead[];
  /** Tools whose code is in the page, e.g. "Shopify". */
  tools: string[];
  note: string | null;
}

/** Marks that these tools leave in the public code of a page. */
const TOOLS: [string, RegExp][] = [
  ['Shopify', /cdn\.shopify\.com|Shopify\.theme/i],
  ['WooCommerce', /plugins\/woocommerce|woocommerce-(?:page|js|no-js)/i],
  ['WordPress', /wp-content|wp-includes/i],
  ['Wix', /static\.wixstatic\.com/i],
  ['Webflow', /assets\.website-files\.com|data-wf-site/i],
  ['Meta Pixel', /connect\.facebook\.net\/[^"']{0,20}fbevents\.js|fbq\(/i],
  ['Google Analytics', /googletagmanager\.com\/gtag|google-analytics\.com|gtag\(/i],
  ['Google Tag Manager', /googletagmanager\.com\/gtm\.js|GTM-[A-Z0-9]{4,}/],
  ['Google Ads tag', /['"]AW-\d{6,}/],
  ['Microsoft Clarity', /clarity\.ms/i],
  ['Hotjar', /static\.hotjar\.com/i],
  ['WhatsApp chat button', /wa\.me\/|api\.whatsapp\.com\/send|wa\.link\//i],
  ['Razorpay', /(?:checkout|cdn)\.razorpay\.com/i],
  ['GoKwik', /gokwik\.(?:co|io|in)\b|gokwik[\w-]{0,40}\.js/i],
  ['Judge.me reviews', /cdn\.judge\.me|judgeme[\w-]{0,40}\.js|jdgm-/i],
  ['Klaviyo', /static\.klaviyo\.com|klaviyo[\w-]{0,40}\.js/i],
  ['Interakt', /interakt\.(?:ai|shop|js)\b/i],
  ['HubSpot', /js\.hs-scripts\.com|hsforms/i],
  ['Calendly', /calendly\.com/i],
  ['Tawk.to chat', /embed\.tawk\.to/i],
];

export function findTools(html: string): string[] {
  return TOOLS.filter(([, mark]) => mark.test(html)).map(([name]) => name);
}

/** Bounded, and never past the next closing tag: the HTML comes from strangers. */
function texts(html: string, pattern: RegExp, limit: number): string[] {
  const found = new Set<string>();
  for (const match of html.matchAll(pattern)) {
    const line = shorten(htmlToText(match[1]), HEADING_LENGTH);
    if (/\p{L}/u.test(line)) found.add(line);
    if (found.size === limit) break;
  }
  return [...found];
}

export function readPage(page: {
  url: string;
  title: string | null;
  text: string;
  html: string;
}): SitePageRead {
  const html = dropBetween(
    page.html,
    /<(script|style|noscript|svg)\b/gi,
    ([, tag]) => `</${tag.toLowerCase()}>`
  );
  return {
    url: page.url,
    title: page.title,
    headings: texts(html, /<h[1-3]\b[^<>]{0,1000}>([\s\S]{0,600}?)<\/h[1-3]>/gi, MAX_HEADINGS),
    buttons: texts(
      html,
      /<(?:button\b[^<>]{0,1000}|a\b[^<>]{0,300}(?:btn|button|cta)[^<>]{0,700})>([\s\S]{0,300}?)<\/(?:button|a)>/gi,
      MAX_BUTTONS
    ),
    text: page.text.slice(0, PAGE_TEXT_LENGTH),
  };
}

async function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new HttpError(400, 'The website took too long to answer')),
      Math.max(0, ms)
    );
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** What fails becomes a note, so that one closed site does not stop the others. */
export async function readSite(name: string, url: string): Promise<SiteRead> {
  const deadline = Date.now() + SITE_BUDGET_MS;
  let home: Awaited<ReturnType<typeof loadWebPage>>;
  try {
    home = await within(SITE_BUDGET_MS, loadWebPage(url));
  } catch (error) {
    const reason = error instanceof HttpError ? error.message : 'It could not be loaded';
    return { name, url, pages: [], tools: [], note: `${reason}.` };
  }
  const others = await Promise.all(
    pickPages(home.html, home.url, EXTRA_PAGES).map(async (address) => {
      const page = await within(deadline - Date.now(), loadWebPage(address)).catch(() => null);
      return page && sameSite(page.url, home.url) ? page : null;
    })
  );
  const pages = [home, ...others.filter((page) => page !== null)];
  const seen = new Set<string>();
  const read = pages
    .filter((page) => !seen.has(page.url) && seen.add(page.url))
    .map(readPage)
    .filter((page) => page.text || page.headings.length > 0);
  return {
    name,
    url: home.url,
    pages: read,
    tools: findTools(pages.map((page) => page.html).join('\n')),
    note: read.length === 0 ? 'The site has almost no text we can read.' : null,
  };
}

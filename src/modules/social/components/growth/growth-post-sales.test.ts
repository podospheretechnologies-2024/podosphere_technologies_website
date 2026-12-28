import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PostSalesPanel, PostSalesRow, SalesSum } from '../../types/post-sales';

const answer = vi.hoisted(() => ({ data: undefined as unknown, asked: [] as (string | null)[] }));
vi.mock('./growth-api', async (load) => ({
  ...(await load<object>()),
  useGrowth: (path: string | null) => {
    answer.asked.push(path);
    return { data: path?.startsWith('/post-sales') ? answer.data : undefined, mutate: vi.fn() };
  },
}));

import { ContentTab } from './growth-content';
import { PostSalesSection } from './growth-post-sales';
import { PostSalesTools } from './growth-post-sales-tools';

const sampleLink = 'https://app.test/l/Ab3dE6gh';
const rupees = (orders: number, amount: number): SalesSum => ({
  orders,
  sales: orders ? [{ currency: 'INR', amount }] : [],
});
const row = (postGroup: string, extra: Partial<PostSalesRow> = {}): PostSalesRow => ({
  postGroup,
  title: `Post ${postGroup}`,
  publishedAt: '2026-12-10T10:00:00.000Z',
  channels: [
    { integrationId: 'ig', name: 'Asha', provider: 'instagram', url: null, own: rupees(0, 0) },
  ],
  clicks: null,
  total: rupees(0, 0),
  code: rupees(0, 0),
  lastClick: rupees(0, 0),
  earlierClick: rupees(0, 0),
  codes: [],
  links: [],
  ...extra,
});

function panel(extra: Partial<PostSalesPanel> = {}): PostSalesPanel {
  return {
    store: {
      connected: true,
      name: 'Asha',
      url: 'https://asha.in',
      linkTracking: false,
      sampleLink,
    },
    sync: { syncedAt: '2026-12-28T00:00:00.000Z', unreadSince: null, state: 'ok', error: null },
    summary: {
      from: '2026-11-29',
      to: '2026-12-28',
      coverage: { orders: 60, known: 42, cancelled: 1 },
      totals: {
        code: rupees(3, 3000),
        last_click: rupees(5, 4500),
        first_click: rupees(2, 1800),
        channel: rupees(12, 11000),
        other: rupees(20, 21000),
        unknown: rupees(18, 16000),
      },
      channels: [{ channel: 'instagram', ...rupees(12, 11000) }],
      posts: [
        row('best', {
          clicks: 140,
          total: rupees(8, 7500),
          code: rupees(3, 3000),
          lastClick: rupees(5, 4500),
          earlierClick: rupees(2, 1800),
          codes: [{ id: 'c1', code: 'REEL10' }],
        }),
        row('quiet'),
      ],
    },
    canEdit: true,
    canApprove: true,
    ...extra,
  };
}

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replaceAll('&#x27;', "'")
    .replace(/\s+/g, ' ')
    .replace(/ ([.,])/g, '$1');
const render = (data: PostSalesPanel | undefined) => {
  answer.data = data;
  return renderToStaticMarkup(createElement(PostSalesSection, { days: '30', onDays: () => {} }));
};
const quiet = () => {
  const data = panel();
  for (const sum of Object.values(data.summary!.totals)) Object.assign(sum, rupees(0, 0));
  data.summary!.posts = [row('quiet')];
  data.summary!.channels = [];
  return data;
};

beforeEach(() => {
  answer.asked = [];
});

describe('Sales from posts', () => {
  it('shows orders, sales and how sure they are', () => {
    const html = render(panel());
    const out = text(html);
    expect(answer.asked).toEqual(['/post-sales?days=30']);
    expect(out).toContain('Shopify told us where 42 of 60 orders came from.');
    expect(out).toContain('1 cancelled order is left out.');
    expect(out).toContain('Last checked:');
    expect(out).toMatch(/Post best Instagram 10 Dec 2026 140 8 ₹7,500 Code used 3 Last click 5/);
    expect(out).toContain('2 orders · ₹1,800');
    expect(out).toMatch(/Post quiet Instagram 10 Dec 2026 – 0 –/);
    expect(out).toMatch(/From Instagram, post not known .*? 12 ₹11,000/);
    expect(out).toMatch(/Other sources .*? 20 ₹21,000/);
    expect(out).toMatch(/Not known .*? 18 ₹16,000/);
    // The earlier clicks stand beside the total, never in it.
    expect(out).toMatch(
      /Total Without the 2 orders under Earlier click 58 ₹55,500 2 orders · ₹1,800/
    );
  });

  it('explains the three levels, and names every column and control', () => {
    const html = render(panel());
    const out = text(html);
    for (const term of ['Code used:', 'Last click:', 'Earlier click:']) expect(out).toContain(term);
    expect(html).toContain('<caption');
    expect(html.match(/scope="col"/g)).toHaveLength(9);
    expect(html).toContain('aria-label="Code and links of Post best"');
    // Phones get cards in place of the wide table.
    expect(html).toContain('hidden overflow-x-auto lg:block');
    expect(html).toContain('lg:hidden');
  });

  it('has a switch only for people who may approve, off at first', () => {
    const box = (data: PostSalesPanel) => /<input[^>]*type="checkbox"[^>]*>/.exec(render(data))![0];
    expect(box(panel())).not.toMatch(/checked|disabled/);
    expect(box(panel({ canApprove: false }))).toContain('disabled');
    const on = panel();
    on.store.linkTracking = true;
    expect(box(on)).toContain('checked');
  });

  it('gives viewers no buttons to change things', () => {
    const out = text(render(panel({ canEdit: false, canApprove: false })));
    expect(out).not.toMatch(/Refresh|Add code/);
    expect(out).toContain('Changing this needs the Approve right.');
  });

  it('asks for a store first', () => {
    const none = { connected: false, name: null, url: null, linkTracking: false, sampleLink };
    const out = text(render(panel({ store: none, summary: null })));
    expect(out).toContain("Connect this client's Shopify store in Setup");
    expect(out).not.toContain('Refresh');
  });

  it('shows no numbers before the first check', () => {
    const data = quiet();
    data.sync = { syncedAt: null, unreadSince: null, state: null, error: null };
    data.summary!.coverage = { orders: 0, known: 0, cancelled: 0 };
    const out = text(render(data));
    expect(out).toContain('have not been read yet');
    expect(out).not.toMatch(/Shopify told us|Not known|Total/);
    expect(out).toMatch(/Post quiet Instagram 10 Dec 2026 – – –/);
  });

  it('says when nothing could be matched', () => {
    expect(text(render(quiet()))).toContain('No order could be matched to a post in these days.');
    expect(text(render(panel()))).not.toContain('No order could be matched');
  });

  it.each([
    ['codes_only', 'refused', /protected customer data is not allowed.*coupon code only/],
    ['capped', null, /more orders than one check can read.*not complete yet/],
    ['refused', 'No permission.', /did not let us read the orders\. No permission\..*from earlier/],
    ['ok', 'Login ended.', /The last check: Login ended\. The numbers below are from earlier/],
  ] as const)('tells about the state %s', (state, error, expected) => {
    const sync = { syncedAt: '2026-12-28T00:00:00.000Z', unreadSince: null, state, error };
    expect(text(render(panel({ sync })))).toMatch(expected);
  });

  it('says that older orders are still to be read', () => {
    const sync = {
      ...{ syncedAt: '2026-12-28T00:00:00.000Z', unreadSince: '2026-12-10T10:00:00.000Z' },
      ...{ state: 'ok' as const, error: null },
    };
    expect(text(render(panel({ sync })))).toMatch(
      /Older orders, from 10 Dec 2026 on, still have to be read.*Press Refresh/
    );
    expect(text(render(panel()))).not.toContain('Older orders');
  });

  it('shows what followers will see before the switch is turned on', () => {
    const out = text(render(panel()));
    expect(out).toContain('Link in your text https://asha.in');
    expect(out).toMatch(/Followers will see, for example https:\/\/app\.test ?\/l\/Ab3dE6gh/);
    expect(out).toContain(
      'Only links that start with https:// or http:// are tracked, not “asha.in” alone.'
    );
  });

  it('says what the amounts are', () => {
    const out = text(render(panel()));
    expect(out).toContain('Sales is the order total as it stands now.');
    expect(out).toContain('Cash on delivery orders count before they are paid.');
    expect(out).toContain('A returned order still counts as an order');
  });
});

describe('code and links of a post', () => {
  const tools = (post: PostSalesRow, others: PostSalesRow[] = [], canEdit = true) =>
    text(
      renderToStaticMarkup(
        createElement(PostSalesTools, {
          post,
          posts: [post, ...others],
          storeUrl: 'https://asha.in',
          canEdit,
          onChanged: async () => undefined,
          onClose: () => {},
        })
      )
    );
  const codes = [{ id: 'c1', code: 'REEL10' }];

  it('says which codes to use, and when one is on two posts', () => {
    const out = tools(row('a', { codes }), [row('b', { codes })]);
    expect(out).toContain('Use a code that appears only in this post.');
    expect(out).toContain('Also on another post: an order counts for the latest one.');
    expect(tools(row('a', { codes }))).not.toContain('Also on another post');
  });

  it('shows links to copy, and no forms to viewers', () => {
    const shortUrl = 'https://app.test/l/abcd1234';
    const link = { id: 'l', integrationId: 'ig', kind: 'bio' as const, shortUrl, clicks: 4 };
    const post = row('a', { links: [{ ...link, targetUrl: 'https://asha.in' }] });
    expect(tools(post)).toMatch(/abcd1234 Copy For the bio · Instagram · 4 clicks/);
    expect(tools(post, [], false)).not.toMatch(/Get link|Add code|Remove/);
  });
});

it('puts Orders and Sales on the posted table only once orders were read', () => {
  const tab = () => {
    const html = renderToStaticMarkup(createElement(ContentTab, { canReview: true }));
    return text(html);
  };
  answer.data = panel();
  expect(tab()).toContain('Orders and Sales count coupon codes and last clicks');
  answer.data = panel({ sync: { syncedAt: null, unreadSince: null, state: null, error: null } });
  expect(tab()).not.toContain('Orders and Sales count');
});

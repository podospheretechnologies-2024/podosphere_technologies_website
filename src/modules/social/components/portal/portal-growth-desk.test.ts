import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { PortalGrowthOverview } from '../../server/portal/portal-growth.service';
import { GrowthBlogCard } from './growth-blog-card';
import { GrowthCampaignCard } from './growth-campaign-card';
import { PerformancePanel, PortalGrowthDesk } from './portal-growth-desk';

type Hero = PortalGrowthOverview['hero'];
const totals = { orders: 9, sales: 90000, spend: 13120, roas: 6.86, roasSince: null, aov: 10000 };
const shopify = {
  connected: true,
  shopName: 'Shop',
  currency: 'INR',
  since: '2026-11-29',
  until: '2026-12-28',
  showSpend: true,
  totals,
  days: [{ date: '2026-12-28', orders: 9, sales: 90000, spend: 13120 }],
};

function overview(hero: Partial<Hero> = {}): PortalGrowthOverview {
  const showSpend = hero.showSpend ?? true;
  const shop = {
    ...shopify,
    showSpend,
    totals: showSpend ? totals : { ...totals, spend: null, roas: null },
  };
  return {
    hero: {
      since: '2026-11-29',
      until: '2026-12-28',
      currency: 'INR',
      adCurrency: 'INR',
      storeConnected: true,
      storeNote: null,
      showSpend: true,
      websiteMode: false,
      targetRoas: 10,
      targetCpl: 200,
      roas: 6.86,
      roasSince: null,
      cpl: 219,
      onTarget: false,
      hasAds: true,
      kpis: {
        posts: 3,
        orders: 9,
        sales: 90000,
        aov: 10000,
        spend: 13120,
        spendParts: [{ currency: 'INR', amount: 13120 }],
        metaSpend: 13120,
        sessions: 300,
        leads: 60,
        purchases: 4,
        pendingCampaigns: 0,
        draftBlogs: 0,
      },
      shopify: shop,
      website: null,
      ...hero,
    },
    performance: {
      since: '2026-11-29',
      until: '2026-12-28',
      currency: 'INR',
      adCurrency: 'INR',
      storeConnected: true,
      storeNote: null,
      showSpend,
      shopify: shop,
      ads: {
        connected: true,
        totals: {
          spend: null,
          spendParts: [],
          purchases: 4,
          revenue: null,
          leads: 60,
          roas: null,
        },
        days: [],
        campaigns: [
          {
            name: 'Wedding',
            status: 'ACTIVE',
            currency: 'INR',
            spend: showSpend ? 13120 : null,
            purchases: 4,
            revenue: null,
            leads: 0,
            roas: showSpend ? 2.5 : null,
          },
        ],
      },
    },
    sales: { shopify: shop, website: null },
  };
}
const desk = (hero?: Partial<Hero>) =>
  renderToStaticMarkup(createElement(PortalGrowthDesk, { initial: overview(hero), canAct: true }));
const performance = (hero?: Partial<Hero>) =>
  renderToStaticMarkup(
    createElement(PerformancePanel, { data: overview(hero).performance, currency: 'INR' })
  );

describe('Growth page of the client', () => {
  it('says the numbers in words, with Indian dates', () => {
    const out = desk({ roasSince: '2026-12-10' });
    expect(out).toContain('Sales for every ₹1 on ads');
    expect(out).toContain('₹6.86');
    expect(out).toContain('Target ₹10. Below the target.');
    expect(out).toContain('Counted from 10 Dec 2026');
    expect(out).toContain('29 Nov 2026 to 28 Dec 2026');
    expect(out).not.toMatch(/ROAS|AOV|CPL|Pixel|2026-1/);
    expect(performance()).toContain('28 Dec 2026');
    expect(performance()).toContain('₹2.5 sales for every ₹1');
    expect(performance()).not.toMatch(/ROAS|2026-1|ACTIVE/);
  });

  it('shows what waits for the client and none of the agency’s own to-dos', () => {
    expect(desk()).not.toMatch(/Report is due|to build|not linked/);
    const { kpis } = overview().hero;
    const out = desk({ kpis: { ...kpis, pendingCampaigns: 2, draftBlogs: 1 } });
    expect(out).toContain('2 ads waiting for your OK');
    expect(out).toContain('1 blog to read');
  });

  it('shows sales in place of the ad numbers that are hidden', () => {
    const hidden = { showSpend: false, roas: null, cpl: null, targetRoas: null, targetCpl: null };
    const out = desk(hidden) + performance(hidden);
    expect(out).toContain('₹90,000');
    expect(out).toContain('Wedding');
    expect(out).not.toMatch(/spen[dt]|on ads|target/i);
  });
});

describe('what the client decides on', () => {
  const ad = {
    id: 'ad',
    campaignName: 'Wedding Jan',
    objective: 'Sales',
    budgetNote: '₹500 per day' as string | null,
    adsetName: 'Jaipur',
    audience: 'Women 25-45',
    adName: 'Ad one',
    format: 'Reel',
    hook: null,
    primaryText: null,
    headline: null,
    description: null,
    cta: null,
    landingPage: null,
    product: null,
    status: 'pending',
    feedback: null,
    decidedAt: null,
    createdAt: '2026-12-01T00:00:00.000Z',
  };
  const card = (item: typeof ad) =>
    renderToStaticMarkup(
      createElement(GrowthCampaignCard, { item, canAct: true, busy: false, onDecide: () => {} })
    );

  it('an ad comes with its budget, audience and type', () => {
    const out = card(ad);
    for (const text of ['₹500 per day', 'Women 25-45', 'Reel', 'Approve', 'Needs you']) {
      expect(out).toContain(text);
    }
    expect(card({ ...ad, budgetNote: null })).not.toContain('Budget');
  });

  it('a blog can be read in full, as text', () => {
    const text = `${'Silk needs air. '.repeat(100)}<b>The end</b>`;
    const blog = {
      id: 'b',
      title: 'Silk',
      angle: null,
      metaDescription: null,
      text: text as string | null,
      status: 'draft',
      feedback: null,
      publishedUrl: null,
      publishedAt: null,
      createdAt: '',
      updatedAt: '',
    };
    const html = (item: typeof blog) =>
      renderToStaticMarkup(
        createElement(GrowthBlogCard, {
          blog: item,
          canAct: true,
          busy: false,
          onDecide: () => {},
        })
      );
    const out = html(blog);
    expect(out).toContain('Read the whole blog');
    expect(out).toContain('&lt;b&gt;The end&lt;/b&gt;');
    // Nothing to read yet, nothing to approve.
    expect(html({ ...blog, text: null })).toMatch(/disabled=""[^>]*>Approve/);
  });
});

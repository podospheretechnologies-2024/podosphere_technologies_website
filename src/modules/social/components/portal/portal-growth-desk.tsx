'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Button } from '@/shared/components/ui/button';
import { cn } from '@/shared/lib/cn';
import { dayLabel, dayRangeLabel, instantDayLabel } from '@/shared/lib/day-label';
import { apiFetch, ApiError } from '@/shared/lib/fetcher';
import { PORTAL_POST_STATE_LABEL } from '@/modules/social/config/portal-post-states';
import { formatDayTime } from '@/modules/social/lib/portal-calendar';
import { formatMoneyParts } from '@/modules/social/lib/money-parts';
import type { PortalGrowthOverview } from '@/modules/social/server/portal/portal-growth.service';
import type { PortalGrowthContentSummary } from '@/modules/social/server/portal/portal-growth-content.service';
import type { PortalGrowthDeskReport } from '@/modules/social/server/portal/portal-growth-reports.service';
import type { PortalGrowthCampaignItem } from '@/modules/social/server/portal/portal-growth-campaigns.service';
import type { PortalGrowthBlogItem } from '@/modules/social/server/portal/portal-growth-blogs.service';
import type { PortalGrowthIdeaItem } from '@/modules/social/server/portal/portal-growth-ideas.service';
import { GrowthBlogCard } from './growth-blog-card';
import { GrowthCampaignCard } from './growth-campaign-card';
import { LoadError } from './load-error';

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'performance', label: 'Performance' },
  { id: 'website', label: 'Website' },
  { id: 'content', label: 'Content' },
  { id: 'reports', label: 'Reports' },
  { id: 'campaigns', label: 'Campaign plan' },
  { id: 'blogs', label: 'Blogs' },
  { id: 'ideas', label: 'Idea box' },
] as const;

type TabId = (typeof TABS)[number]['id'];

const PRESETS = [
  { id: '7d', label: 'Last 7 days' },
  { id: '30d', label: 'Last 30 days' },
  { id: 'month', label: 'This month' },
  { id: 'life', label: 'All days' },
] as const;

type PresetId = (typeof PRESETS)[number]['id'];

function money(value: number | null | undefined, currency: string) {
  if (value == null) return '—';
  try {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency,
      maximumFractionDigits: 0,
    }).format(value);
  } catch {
    return `${currency} ${value.toFixed(0)}`;
  }
}

function count(value: number | null | undefined) {
  if (value == null) return '—';
  return new Intl.NumberFormat('en-IN').format(value);
}

/** A ROAS in words: "₹6.86", the sales for every ₹1 spent on ads. */
function salesPerOne(value: number | null | undefined, currency: string) {
  if (value == null) return '—';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency,
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(value);
}

function pct(num: number | null | undefined, den: number | null | undefined) {
  if (num == null || den == null || den <= 0) return '—';
  return `${((num / den) * 100).toFixed(1)}%`;
}

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="border-border bg-surface rounded-xl border p-4 shadow-sm">
      <p className="text-muted-foreground text-sm">{label}</p>
      <p className="text-foreground mt-1 text-2xl font-bold tabular-nums">{value}</p>
      {note ? <p className="text-muted-foreground mt-1 text-xs">{note}</p> : null}
    </div>
  );
}

function HeroStat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-xl bg-white/10 px-3 py-2">
      <p className="text-[11px] font-semibold tracking-wide text-white/70 uppercase">{label}</p>
      <p className="mt-0.5 text-xl font-bold text-white tabular-nums">{value}</p>
      {note ? <p className="mt-0.5 text-[11px] text-white/65">{note}</p> : null}
    </div>
  );
}

function HeroNumber({
  label,
  value,
  note,
  bar,
}: {
  label: string;
  value: string;
  note: string;
  /** How much of the target is reached, in percent. */
  bar?: number;
}) {
  return (
    <>
      <div className="text-xs font-semibold tracking-wider text-white/70 uppercase">{label}</div>
      <div className="mt-1 text-5xl font-bold tabular-nums">{value}</div>
      {bar == null ? null : (
        <div className="relative mt-3 h-3 rounded-full bg-white/20">
          <i
            className="absolute inset-y-0 left-0 rounded-full bg-white"
            style={{ width: `${Math.min(100, bar)}%`, minWidth: 4 }}
          />
        </div>
      )}
      <div className="mt-1 text-xs text-white/75">{note}</div>
    </>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="border-border bg-surface text-muted-foreground rounded-xl border p-10 text-center text-sm">
      {children}
    </div>
  );
}

export function PortalGrowthDesk({
  initial,
  canAct,
}: {
  initial: PortalGrowthOverview;
  canAct: boolean;
}) {
  const [tab, setTab] = useState<TabId>('overview');
  const [preset, setPreset] = useState<PresetId>('30d');
  const [overview, setOverview] = useState(initial);
  const [loadingRange, setLoadingRange] = useState(false);
  /** The range that did not load. The numbers on screen stay those of `preset`. */
  const [failedRange, setFailedRange] = useState<PresetId | null>(null);
  const hero = overview.hero;
  const currency = hero.currency;

  const reloadOverview = useCallback(async (id: PresetId) => {
    setLoadingRange(true);
    setFailedRange(null);
    try {
      const data = await apiFetch<PortalGrowthOverview>(`/api/portal/growth?preset=${id}`);
      setOverview(data);
      setPreset(id);
    } catch {
      setFailedRange(id);
    } finally {
      setLoadingRange(false);
    }
  }, []);

  return (
    <div className="min-w-0 space-y-4 overflow-x-hidden">
      <div>
        <h2 className="text-foreground text-2xl font-bold">Growth</h2>
        <p className="text-muted-foreground mt-1 text-sm">
          Sales, ads, website and content of your brand.
        </p>
      </div>

      {hero.storeNote ? (
        <p className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning">
          {hero.storeNote}
        </p>
      ) : null}

      <div className="border-border bg-surface flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3">
        <div className="flex flex-wrap items-center gap-1">
          {PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              aria-pressed={preset === p.id}
              disabled={loadingRange}
              onClick={() => (p.id === preset ? undefined : void reloadOverview(p.id))}
              className={cn(
                'min-h-10 rounded-full px-3 py-1 text-sm',
                preset === p.id
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:bg-surface-muted'
              )}
            >
              {p.label}
            </button>
          ))}
        </div>
        <span className="text-muted-foreground text-sm">
          {loadingRange ? 'Loading…' : dayRangeLabel(hero.since, hero.until)}
        </span>
      </div>

      {failedRange ? (
        <LoadError
          message={`Could not load "${PRESETS.find((p) => p.id === failedRange)?.label}". The numbers below are still for ${dayRangeLabel(hero.since, hero.until)}.`}
          onRetry={() => void reloadOverview(failedRange)}
        />
      ) : null}

      <OverviewHero hero={hero} currency={currency} onGo={setTab} />

      <nav
        aria-label="Growth sections"
        className="bg-background sticky top-0 z-10 -mx-1 flex gap-1 overflow-x-auto px-1 py-1"
      >
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            aria-pressed={tab === t.id}
            onClick={() => setTab(t.id)}
            className={cn(
              'border-border min-h-10 shrink-0 rounded-full border px-3 py-1.5 text-sm whitespace-nowrap',
              tab === t.id
                ? 'bg-foreground text-background'
                : 'bg-surface text-muted-foreground hover:bg-surface-muted'
            )}
          >
            {t.label}
            {t.id === 'campaigns' && hero.kpis.pendingCampaigns > 0 ? (
              <span className="bg-danger ml-1.5 rounded-full px-1.5 text-xs text-white">
                {hero.kpis.pendingCampaigns}
              </span>
            ) : null}
            {t.id === 'blogs' && hero.kpis.draftBlogs > 0 ? (
              <span className="bg-danger ml-1.5 rounded-full px-1.5 text-xs text-white">
                {hero.kpis.draftBlogs}
              </span>
            ) : null}
          </button>
        ))}
      </nav>

      {tab === 'overview' ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Stat label="Posts published" value={count(hero.kpis.posts)} note="From your calendar" />
          <Stat
            label="Ads and blogs waiting for you"
            value={String(hero.kpis.pendingCampaigns + hero.kpis.draftBlogs)}
            note={`Ads: ${hero.kpis.pendingCampaigns}, blogs: ${hero.kpis.draftBlogs}`}
          />
          {!hero.storeConnected ? (
            <Stat label="Store" value="Not connected" note="Ads and website analytics still show" />
          ) : (
            <Stat label="Store" value={hero.shopify.shopName ?? 'Shopify'} note="Connected" />
          )}
        </div>
      ) : null}
      {tab === 'performance' ? (
        <PerformancePanel data={overview.performance} currency={currency} />
      ) : null}
      {tab === 'website' ? <WebsitePanel website={hero.website} /> : null}
      {tab === 'content' ? <ContentPanel /> : null}
      {tab === 'reports' ? <ReportsPanel /> : null}
      {tab === 'campaigns' ? (
        <CampaignsPanel
          canAct={canAct}
          onChanged={() => {
            void reloadOverview(preset);
          }}
        />
      ) : null}
      {tab === 'blogs' ? (
        <BlogsPanel
          canAct={canAct}
          onChanged={() => {
            void reloadOverview(preset);
          }}
        />
      ) : null}
      {tab === 'ideas' ? <IdeasPanel canAct={canAct} /> : null}
    </div>
  );
}

function OverviewHero({
  hero,
  currency,
  onGo,
}: {
  hero: PortalGrowthOverview['hero'];
  currency: string;
  onGo: (tab: TabId) => void;
}) {
  const { websiteMode, showSpend, targetCpl, targetRoas, cpl, kpis } = hero;
  const adCurrency = hero.adCurrency ?? currency;
  const spend = showSpend ? (
    <HeroStat
      label="Spent on ads"
      value={formatMoneyParts(kpis.spendParts) || '—'}
      note={hero.hasAds ? 'Facebook and Instagram' : undefined}
    />
  ) : null;

  const needs: { label: string; go: TabId }[] = [];
  if (kpis.pendingCampaigns > 0) {
    needs.push({
      label: `${kpis.pendingCampaigns} ad${kpis.pendingCampaigns === 1 ? '' : 's'} waiting for your OK`,
      go: 'campaigns',
    });
  }
  if (kpis.draftBlogs > 0) {
    needs.push({
      label: `${kpis.draftBlogs} blog${kpis.draftBlogs === 1 ? '' : 's'} to read`,
      go: 'blogs',
    });
  }

  return (
    <section className="grid gap-5 rounded-2xl bg-gradient-to-br from-[#3d2163] to-[#7a3f8f] p-5 text-white md:grid-cols-[1.1fr_1.4fr]">
      <div>
        {!showSpend ? (
          <HeroNumber
            label={hero.storeConnected ? 'Sales' : 'Leads from ads'}
            value={hero.storeConnected ? money(kpis.sales, currency) : count(kpis.leads)}
            note={dayRangeLabel(hero.since, hero.until)}
          />
        ) : websiteMode ? (
          <HeroNumber
            label="Cost per lead"
            value={money(cpl, adCurrency)}
            bar={
              cpl == null || !targetCpl ? 0 : Math.max(8, (targetCpl / Math.max(cpl, 0.01)) * 100)
            }
            note={
              cpl == null || targetCpl == null
                ? 'No leads from ads in these dates yet.'
                : `Target ${money(targetCpl, adCurrency)} or less. ${
                    cpl <= targetCpl ? 'On target.' : 'Above the target.'
                  }`
            }
          />
        ) : (
          <HeroNumber
            label={`${hero.storeConnected ? 'Sales' : 'Sales from ads'} for every ${salesPerOne(1, adCurrency)} on ads`}
            value={salesPerOne(hero.roas, adCurrency)}
            bar={hero.roas == null || !targetRoas ? 0 : (hero.roas / targetRoas) * 100}
            note={
              hero.hasAds && hero.adCurrency !== currency
                ? 'Your sales and your ads are in different currencies, so they cannot be compared.'
                : hero.roas == null || targetRoas == null
                  ? 'Waiting for sales and ad spend in these dates.'
                  : [
                      `Target ${salesPerOne(targetRoas, adCurrency)}.`,
                      hero.onTarget ? 'On or above the target.' : 'Below the target.',
                      hero.roasSince
                        ? `Counted from ${dayLabel(hero.roasSince)}, the first day with both sales and ad spend.`
                        : '',
                    ].join(' ')
            }
          />
        )}
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {websiteMode ? (
          <>
            <HeroStat label="Leads" value={count(kpis.leads)} note="Counted by Facebook" />
            {spend}
            <HeroStat label="Sales from ads" value={count(kpis.purchases)} />
            <HeroStat label="Website visits" value={count(kpis.sessions)} />
          </>
        ) : (
          <>
            <HeroStat
              label="Sales"
              value={money(kpis.sales, currency)}
              note={hero.storeConnected ? 'From your store' : 'Store not connected'}
            />
            {spend}
            <HeroStat
              label="Orders"
              value={count(kpis.orders)}
              note={kpis.aov != null ? `Average order ${money(kpis.aov, currency)}` : undefined}
            />
            <HeroStat
              label="Website visits"
              value={count(kpis.sessions)}
              note={
                kpis.sessions && kpis.orders != null
                  ? `${pct(kpis.orders, kpis.sessions)} of them ordered`
                  : undefined
              }
            />
            <HeroStat
              label="Leads from ads"
              value={count(kpis.leads)}
              note={cpl != null ? `Cost per lead ${money(cpl, adCurrency)}` : 'Counted by Facebook'}
            />
            <HeroStat
              label="Sales from ads"
              value={count(kpis.purchases)}
              note="Counted by Facebook"
            />
          </>
        )}
      </div>

      {needs.length > 0 ? (
        <div className="flex flex-wrap gap-2 md:col-span-2">
          {needs.map((n) => (
            <button
              key={n.go}
              type="button"
              onClick={() => onGo(n.go)}
              className="min-h-10 rounded-lg border border-white bg-white px-3 py-1 text-sm font-semibold text-[#3d2163]"
            >
              {n.label}
            </button>
          ))}
        </div>
      ) : null}
    </section>
  );
}

const CAMPAIGN_STATUS: Record<string, string> = {
  ACTIVE: 'Running',
  PAUSED: 'Paused',
  UNKNOWN: 'Ended',
};

export function PerformancePanel({
  data,
  currency,
}: {
  data: PortalGrowthOverview['performance'];
  currency: string;
}) {
  const shopify = data.shopify;
  const ads = data.ads;
  const adCurrency = data.adCurrency ?? currency;

  return (
    <div className="space-y-8">
      {shopify.connected ? (
        <section>
          <h3 className="text-foreground mb-3 text-lg font-semibold">Your store, day by day</h3>
          <div className="mb-4 grid gap-3 sm:grid-cols-3">
            <Stat label="Orders" value={count(shopify.totals.orders)} />
            <Stat label="Sales" value={money(shopify.totals.sales, currency)} />
            {shopify.showSpend ? (
              <Stat
                label={`Sales for every ${salesPerOne(1, currency)} on ads`}
                value={salesPerOne(shopify.totals.roas, currency)}
                note={
                  shopify.totals.roasSince
                    ? `Counted from ${dayLabel(shopify.totals.roasSince)}`
                    : undefined
                }
              />
            ) : null}
          </div>
          {shopify.days.length === 0 ? (
            <Empty>No order data in this period yet.</Empty>
          ) : (
            <>
              <ul className="divide-border border-border bg-surface divide-y overflow-hidden rounded-xl border sm:hidden">
                {[...shopify.days].reverse().map((day) => (
                  <li key={day.date} className="flex flex-col gap-1 px-4 py-3">
                    <p className="text-foreground text-sm font-medium">{dayLabel(day.date)}</p>
                    <p className="text-muted-foreground text-xs">
                      {day.orders} orders · {money(day.sales, currency)}
                      {shopify.showSpend ? ` · ${money(day.spend, currency)} on ads` : ''}
                    </p>
                  </li>
                ))}
              </ul>
              <div className="border-border bg-surface hidden overflow-hidden rounded-xl border sm:block">
                <table className="w-full text-left text-sm">
                  <thead className="border-border bg-surface-muted text-muted-foreground border-b text-xs font-medium">
                    <tr>
                      <th className="px-4 py-3">Date</th>
                      <th className="px-4 py-3">Orders</th>
                      <th className="px-4 py-3">Sales</th>
                      {shopify.showSpend ? <th className="px-4 py-3">Spent on ads</th> : null}
                    </tr>
                  </thead>
                  <tbody className="divide-border divide-y">
                    {[...shopify.days].reverse().map((day) => (
                      <tr key={day.date}>
                        <td className="text-foreground px-4 py-2.5">{dayLabel(day.date)}</td>
                        <td className="px-4 py-2.5">{day.orders}</td>
                        <td className="px-4 py-2.5">{money(day.sales, currency)}</td>
                        {shopify.showSpend ? (
                          <td className="px-4 py-2.5">{money(day.spend, currency)}</td>
                        ) : null}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      ) : null}

      <section>
        <h3 className="text-foreground mb-3 text-lg font-semibold">
          Ads on Facebook and Instagram
        </h3>
        {!ads.connected ? (
          <Empty>No ad accounts linked to your brand yet.</Empty>
        ) : (
          <>
            <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {data.showSpend ? (
                <Stat label="Spent on ads" value={formatMoneyParts(ads.totals.spendParts) || '—'} />
              ) : null}
              <Stat label="Sales from ads" value={count(ads.totals.purchases)} />
              <Stat label="Leads" value={count(ads.totals.leads)} />
              {data.showSpend ? (
                <Stat
                  label={`Sales for every ${salesPerOne(1, adCurrency)} on ads`}
                  value={salesPerOne(ads.totals.roas, adCurrency)}
                  note="Only sales that Facebook counted"
                />
              ) : null}
            </div>
            {ads.campaigns.length === 0 ? (
              <Empty>No campaign ran in these dates.</Empty>
            ) : (
              <ul className="divide-border border-border bg-surface divide-y overflow-hidden rounded-xl border">
                {ads.campaigns.map((c, i) => (
                  <li
                    key={`${c.name}-${i}`}
                    className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div>
                      <p className="text-foreground font-medium">{c.name}</p>
                      <p className="text-muted-foreground text-xs">
                        {CAMPAIGN_STATUS[c.status] ?? 'Not running'}
                        {c.leads ? ` · ${c.leads} leads` : ''}
                        {c.purchases ? ` · ${c.purchases} sales` : ''}
                      </p>
                    </div>
                    {data.showSpend ? (
                      <div className="text-foreground text-sm tabular-nums">
                        {money(c.spend, c.currency)} spent
                        {c.roas != null
                          ? ` · ${salesPerOne(c.roas, c.currency)} sales for every ${salesPerOne(1, c.currency)}`
                          : ''}
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </section>
    </div>
  );
}

function WebsitePanel({ website }: { website: PortalGrowthOverview['hero']['website'] }) {
  if (!website) {
    return (
      <Empty>
        Your website numbers are not here yet. Ask your team to connect Google Analytics.
      </Empty>
    );
  }
  return (
    <section>
      <p className="text-muted-foreground mb-3 text-sm">
        {website.propertyName ? `${website.propertyName} · ` : ''}
        {website.since && website.until
          ? dayRangeLabel(website.since, website.until)
          : `Last ${website.days} days`}
      </p>
      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label="Visits" value={count(website.sessions)} />
        <Stat label="Visitors" value={count(website.users)} />
        <Stat label="Purchases" value={count(website.conversions)} />
      </div>
    </section>
  );
}

const CONTENT_STATES = [
  'needs_you',
  'changes_asked',
  'approved',
  'planned',
  'delayed',
  'checking',
  'published',
] as const;

function ContentPanel() {
  const [data, setData] = useState<PortalGrowthContentSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const retry = () => {
    setError(null);
    setTries((count) => count + 1);
  };

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await apiFetch<PortalGrowthContentSummary>('/api/portal/growth/content');
        if (!cancelled) setData(res);
      } catch (err) {
        if (!cancelled) setError(err instanceof ApiError ? err.message : 'Could not load content.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [tries]);

  if (error) return <LoadError message={error} onRetry={retry} />;
  if (!data) return <Empty>Loading content…</Empty>;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {CONTENT_STATES.filter((state) => state !== 'checking' || data.counts.checking > 0).map(
          (state) => (
            <Stat
              key={state}
              label={PORTAL_POST_STATE_LABEL[state]}
              value={count(data.counts[state])}
            />
          )
        )}
      </div>
      {data.items.length === 0 ? (
        <Empty>No posts here yet.</Empty>
      ) : (
        <ul className="divide-border border-border bg-surface divide-y overflow-hidden rounded-xl border">
          {data.items.map((item) => (
            <li key={item.id} className="px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-foreground font-medium">{item.title}</p>
                <span
                  className={cn(
                    'rounded-full px-2 py-0.5 text-xs',
                    item.late ? 'bg-danger/10 text-danger' : 'bg-surface-muted text-muted-foreground'
                  )}
                >
                  {PORTAL_POST_STATE_LABEL[item.stage]}
                </span>
              </div>
              <p className="text-muted-foreground mt-1 text-xs">
                {item.channel} · {formatDayTime(data.timeZone, item.publishDate)}
                {item.url ? (
                  <>
                    {' · '}
                    <a href={item.url} target="_blank" rel="noreferrer" className="underline">
                      Open
                    </a>
                  </>
                ) : null}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ReportsPanel() {
  const [reports, setReports] = useState<PortalGrowthDeskReport[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const retry = () => {
    setError(null);
    setTries((count) => count + 1);
  };

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await apiFetch<{ reports: PortalGrowthDeskReport[] }>(
          '/api/portal/growth/reports'
        );
        if (!cancelled) setReports(res.reports);
      } catch (err) {
        if (!cancelled) setError(err instanceof ApiError ? err.message : 'Could not load reports.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [tries]);

  if (error) return <LoadError message={error} onRetry={retry} />;
  if (!reports) return <Empty>Loading reports…</Empty>;
  if (reports.length === 0) {
    return <Empty>No reports yet. Your team shares them here when they are ready.</Empty>;
  }

  return (
    <ul className="divide-border border-border bg-surface divide-y overflow-hidden rounded-xl border">
      {reports.map((report) => (
        <li
          key={`${report.kind}-${report.id}`}
          className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-start sm:justify-between"
        >
          <div className="min-w-0">
            <p className="text-foreground font-medium">{report.title}</p>
            <p className="text-muted-foreground text-sm">
              {dayRangeLabel(report.periodStart.slice(0, 10), report.periodEnd.slice(0, 10))}
            </p>
            {report.summary ? (
              <details className="mt-1">
                <summary className="text-foreground flex min-h-10 cursor-pointer items-center text-sm font-medium underline underline-offset-2">
                  Read report
                </summary>
                <p className="text-foreground mt-1 text-sm whitespace-pre-wrap">{report.summary}</p>
              </details>
            ) : null}
          </div>
          {report.pdfUrl ? (
            <a
              href={report.pdfUrl}
              target="_blank"
              rel="noreferrer"
              className="bg-foreground text-background inline-flex shrink-0 items-center justify-center rounded-lg px-3 py-2 text-sm font-medium hover:opacity-90"
            >
              Download PDF
            </a>
          ) : report.kind === 'pdf' ? (
            <span className="text-muted-foreground shrink-0 text-sm">PDF preparing…</span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function ReadOnly({ what }: { what: string }) {
  return (
    <p className="text-muted-foreground text-sm">
      You can read this. Ask your team if you want to {what} here.
    </p>
  );
}

function CampaignsPanel({ canAct, onChanged }: { canAct: boolean; onChanged: () => void }) {
  const [items, setItems] = useState<PortalGrowthCampaignItem[] | null>(null);
  const [tries, setTries] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  /** False: only what waits for the client, while something does. */
  const [all, setAll] = useState(false);

  const load = useCallback(async () => {
    const res = await apiFetch<{ items: PortalGrowthCampaignItem[] }>(
      '/api/portal/growth/campaigns'
    );
    setItems(res.items);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        await load();
      } catch (err) {
        if (!cancelled)
          setError(err instanceof ApiError ? err.message : 'Could not load campaigns.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [load, tries]);

  const retry = () => {
    setError(null);
    setTries((count) => count + 1);
  };

  async function decide(id: string, status: 'approved' | 'rejected', feedback?: string) {
    setBusyId(id);
    setError(null);
    try {
      await apiFetch(`/api/portal/growth/campaigns/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, feedback }),
      });
      await load();
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not update campaign.');
    } finally {
      setBusyId(null);
    }
  }

  if (!items && !error) return <Empty>Loading campaign plan…</Empty>;
  if (error && !items) return <LoadError message={error} onRetry={retry} />;

  const list = items ?? [];
  const pending = list.filter((i) => i.status === 'pending');
  const shown = all || pending.length === 0 ? list : pending;

  return (
    <div className="space-y-4">
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      {!canAct ? <ReadOnly what="approve ads" /> : null}
      {list.length === 0 ? (
        <Empty>No ads to look at yet. Your team puts new ideas here before they run.</Empty>
      ) : (
        <ul className="space-y-3">
          {shown.map((item) => (
            <GrowthCampaignCard
              key={item.id}
              item={item}
              canAct={canAct}
              busy={busyId === item.id}
              onDecide={(status, reason) => void decide(item.id, status, reason)}
            />
          ))}
        </ul>
      )}
      {pending.length > 0 && list.length > pending.length ? (
        <Button type="button" variant="secondary" onClick={() => setAll(!all)}>
          {all ? `Only the ${pending.length} waiting for you` : `Show all ${list.length}`}
        </Button>
      ) : null}
    </div>
  );
}

function BlogsPanel({ canAct, onChanged }: { canAct: boolean; onChanged: () => void }) {
  const [blogs, setBlogs] = useState<PortalGrowthBlogItem[] | null>(null);
  const [tries, setTries] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await apiFetch<{ blogs: PortalGrowthBlogItem[] }>('/api/portal/growth/blogs');
    setBlogs(res.blogs);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        await load();
      } catch (err) {
        if (!cancelled) setError(err instanceof ApiError ? err.message : 'Could not load blogs.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [load, tries]);

  const retry = () => {
    setError(null);
    setTries((count) => count + 1);
  };

  async function decide(id: string, action: 'approve' | 'changes', feedback?: string) {
    setBusyId(id);
    setError(null);
    try {
      await apiFetch(`/api/portal/growth/blogs/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, feedback }),
      });
      await load();
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not update blog.');
    } finally {
      setBusyId(null);
    }
  }

  if (!blogs && !error) return <Empty>Loading blogs…</Empty>;
  if (error && !blogs) return <LoadError message={error} onRetry={retry} />;
  const list = blogs ?? [];

  return (
    <div className="space-y-4">
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      {!canAct ? <ReadOnly what="approve blogs" /> : null}
      {list.length === 0 ? (
        <Empty>No blogs to read yet.</Empty>
      ) : (
        <ul className="space-y-3">
          {list.map((blog) => (
            <GrowthBlogCard
              key={blog.id}
              blog={blog}
              canAct={canAct}
              busy={busyId === blog.id}
              onDecide={(action, feedback) => void decide(blog.id, action, feedback)}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function IdeasPanel({ canAct }: { canAct: boolean }) {
  const [ideas, setIdeas] = useState<PortalGrowthIdeaItem[] | null>(null);
  const [tries, setTries] = useState(0);
  const [ask, setAsk] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const res = await apiFetch<{ ideas: PortalGrowthIdeaItem[] }>('/api/portal/growth/ideas');
    setIdeas(res.ideas);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        await load();
      } catch (err) {
        if (!cancelled) setError(err instanceof ApiError ? err.message : 'Could not load ideas.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [load, tries]);

  const retry = () => {
    setError(null);
    setTries((count) => count + 1);
  };

  async function submit() {
    setSaving(true);
    setError(null);
    try {
      await apiFetch('/api/portal/growth/ideas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ask: ask.trim() }),
      });
      setAsk('');
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not send idea.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      {canAct ? (
        <div className="border-border bg-surface rounded-xl border p-4 shadow-sm">
          <p className="text-foreground mb-2 text-sm font-medium">Send an idea to your team</p>
          <p className="text-muted-foreground mb-3 text-xs">
            Your team gets every idea you send here.
          </p>
          {error && ideas ? <p className="mb-2 text-sm text-danger">{error}</p> : null}
          <textarea
            className="border-border w-full rounded-lg border px-3 py-2 text-sm"
            rows={4}
            placeholder="What should we try next?"
            value={ask}
            onChange={(e) => setAsk(e.target.value)}
          />
          <button
            type="button"
            disabled={saving || ask.trim().length < 3}
            onClick={() => void submit()}
            className="bg-foreground text-background mt-3 min-h-11 w-full rounded-lg px-3 py-2 text-sm font-medium hover:opacity-90 disabled:opacity-50 sm:w-auto"
          >
            {saving ? 'Sending…' : 'Send idea'}
          </button>
        </div>
      ) : (
        <ReadOnly what="send ideas" />
      )}

      {error && !ideas ? (
        <LoadError message={error} onRetry={retry} />
      ) : !ideas ? (
        <Empty>Loading ideas…</Empty>
      ) : ideas.length === 0 ? (
        <Empty>No ideas sent yet.</Empty>
      ) : (
        <ul className="divide-border border-border bg-surface divide-y overflow-hidden rounded-xl border">
          {ideas.map((idea) => (
            <li key={idea.id} className="px-4 py-3">
              <p className="text-foreground text-sm whitespace-pre-wrap">{idea.ask}</p>
              <p className="text-muted-foreground mt-1 text-xs">
                {instantDayLabel(idea.createdAt)}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

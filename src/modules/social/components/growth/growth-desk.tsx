'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { dayLabel } from '@/shared/lib/day-label';
import { cn } from '@/shared/lib/cn';
import { Input } from '@/shared/components/ui/input';
import { Button } from '@/shared/components/ui/button';
import { findActiveNavItem } from '../../config/app-nav';
import {
  GROWTH_TABS,
  growthTabLabel,
  parseGrowthTab,
  type GrowthTab,
} from '../../config/growth-tabs';
import { useClientScope } from '../../hooks/use-client-scope';
import { DEFAULT_TARGET_CPL } from '../../server/growth/growth-metrics';
import { ADS_HIDDEN } from '../../lib/insights';
import { formatMoneyParts, type MoneyPart } from '../../lib/money-parts';
import { replaceQueryParam } from '../../lib/query-param.client';
import { count, money, pct, times, useGrowth, type Overview } from './growth-api';
import { Empty, ErrorLine, Pill } from './growth-ui';
import { TodayTab, ReviewTab } from './growth-tasks';
import { PerformanceTab } from './growth-performance';
import { CampaignPlanTab } from './growth-campaign-plan';
import { ContentTab } from './growth-content';
import { CreatorsTab } from './growth-creators';
import { BlogsTab } from './growth-blogs';
import { ImagesTab } from './growth-images';
import { WebsiteTab } from './growth-website';
import { IdeasTab, IdeaBoxTab } from './growth-ideas';
import { ChangeLogTab } from './growth-changelog';
import { ReportsTab } from './growth-reports';
import { SettingsTab } from './growth-settings';
import { ProductPostsTab } from './product-post/product-posts-tab';
import { ReviewsTab } from './review-card/reviews-tab';

const PRESETS = [
  { id: '7d', label: 'Last 7 days' },
  { id: '30d', label: 'Last 30 days' },
  { id: 'month', label: 'This month' },
  { id: 'life', label: 'Lifetime' },
  { id: 'custom', label: 'Custom' },
] as const;

export function GrowthDesk() {
  const { selectedClientId, clients, setSelectedClientId } = useClientScope();
  // The menu and Google's redirect name a tab in the address (?tab=blogs).
  const wantedTab = parseGrowthTab(useSearchParams().get('tab'));
  const [startTab, setStartTab] = useState<GrowthTab>('today');
  if (!selectedClientId)
    return (
      <ClientsSummary
        wantedTab={wantedTab}
        onPick={(id, tab = wantedTab ?? 'today') => {
          setStartTab(tab);
          replaceQueryParam('tab', tab);
          void setSelectedClientId(id);
        }}
        hasClients={clients.length > 0}
      />
    );
  return (
    <ClientDesk key={selectedClientId} initialTab={wantedTab ?? startTab} wantedTab={wantedTab} />
  );
}

interface SummaryRow {
  id: string;
  name: string;
  storeConnected: boolean;
  storeStatus: string | null;
  storeCurrency: string | null;
  clientType: string | null;
  lastError: string | null;
  lastSyncedAt: string | null;
  adsVisible: boolean;
  hasAds: boolean;
  sales7d: number | null;
  orders7d: number | null;
  spend7d: MoneyPart[] | null;
  roas7d: number | null;
  metaRoas7d: number | null;
  targetRoas: number;
  openTasks: number;
  reviewTasks: number;
}

function ClientsSummary({
  onPick,
  hasClients,
  wantedTab,
}: {
  onPick: (id: string, tab?: GrowthTab) => void;
  hasClients: boolean;
  wantedTab: GrowthTab | null;
}) {
  const { data, error, isLoading } = useGrowth<SummaryRow[]>('/summary');
  // Name the tab the way the menu entry that was clicked does ("Shopify sales").
  const menuItem = findActiveNavItem(usePathname(), useSearchParams());
  const connectedCount = data?.filter((row) => row.storeConnected).length ?? 0;
  const storeClients =
    data?.filter((row) => row.clientType === 'store' || row.storeConnected).length ?? 0;
  return (
    <div className="space-y-3">
      <p className="text-muted-foreground text-sm">
        Website and lead clients use CPL on the desk; Shopify is only for stores. Assign Meta/Google
        ads on Ads, GA4 in Setup. Last 7 days
        {/* PS-16b: ratio counts only clients typed 'store' (or already linked); others have no store to link. */}
        {data && data.length > 0
          ? storeClients > 0
            ? ` · ${connectedCount} of ${storeClients} ${storeClients === 1 ? 'store' : 'stores'} linked`
            : ` · ${connectedCount} Shopify ${connectedCount === 1 ? 'store' : 'stores'} linked`
          : ''}
        .
      </p>
      <p className="text-muted-foreground text-xs">
        Client missing? Add it on Clients, then assign its ad account on Ads.
      </p>
      {wantedTab && wantedTab !== 'today' && hasClients && (
        <p role="status" className="text-sm font-semibold">
          Pick a client to open{' '}
          {menuItem?.match?.value === wantedTab ? menuItem.label : growthTabLabel(wantedTab)}
        </p>
      )}
      <ErrorLine error={error?.message ?? null} />
      {isLoading && <Empty>Loading clients…</Empty>}
      {!hasClients && <Empty>No clients yet. Add one on the Clients page.</Empty>}
      {data && data.length > 0 && (
        <div className="border-border overflow-x-auto rounded-xl border">
          <table className="w-full text-sm tabular-nums">
            <thead className="text-muted-foreground text-xs">
              <tr className="border-border border-b">
                {[
                  'Client',
                  'Store',
                  'Sales 7d',
                  'Orders',
                  'Meta spend 7d',
                  'ROAS',
                  'Meta ROAS',
                  'Target',
                  'Open tasks',
                  'To review',
                  '',
                ].map((h) => (
                  <th key={h} className="px-3 py-2 text-left font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.map((row) => (
                <tr key={row.id} className="border-border border-b last:border-0">
                  <td className="px-3 py-2 font-medium">{row.name}</td>
                  <td className="px-3 py-2">
                    {row.storeConnected ? (
                      <Pill tone={row.storeStatus === 'error' ? 'bad' : 'good'}>
                        {row.storeStatus === 'error' ? 'Error' : 'Shopify'}
                      </Pill>
                    ) : (
                      <Pill>Not connected</Pill>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    {money(row.sales7d, row.storeCurrency ?? 'INR')}
                    {row.storeConnected && (row.lastSyncedAt || row.lastError) ? (
                      <div
                        className={cn(
                          'text-[10px] font-normal',
                          row.lastError ? 'text-danger' : 'text-muted-foreground'
                        )}
                      >
                        {row.lastSyncedAt
                          ? `as of ${new Date(row.lastSyncedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`
                          : ''}
                        {row.lastError ? ` · sync failing: ${row.lastError.slice(0, 80)}` : ''}
                      </div>
                    ) : null}
                  </td>
                  <td className="px-3 py-2">{count(row.orders7d)}</td>
                  <td className="px-3 py-2">
                    {!row.adsVisible ? (
                      <Pill>Needs “View ads”</Pill>
                    ) : row.spend7d ? (
                      formatMoneyParts(row.spend7d)
                    ) : (
                      <Pill>{row.hasAds ? 'Google only, open desk' : 'No ad account linked'}</Pill>
                    )}
                  </td>
                  <td
                    className={cn(
                      'px-3 py-2 font-semibold',
                      row.roas7d != null &&
                        (row.roas7d >= row.targetRoas ? 'text-success' : 'text-danger')
                    )}
                  >
                    {times(row.roas7d)}
                  </td>
                  <td className="px-3 py-2">{times(row.metaRoas7d)}</td>
                  <td className="px-3 py-2">{row.targetRoas}x</td>
                  <td className="px-3 py-2">{row.openTasks}</td>
                  <td className="px-3 py-2">{row.reviewTasks}</td>
                  <td className="px-3 py-2">
                    <div className="flex gap-2 whitespace-nowrap">
                      <Button
                        size="sm"
                        variant={row.hasAds ? 'secondary' : undefined}
                        onClick={() => onPick(row.id)}
                      >
                        Open desk
                      </Button>
                      {!row.storeConnected && (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => onPick(row.id, 'settings')}
                        >
                          {row.hasAds ? 'Shopify optional' : 'Setup'}
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function ClientDesk({
  initialTab,
  wantedTab,
}: {
  initialTab: GrowthTab;
  wantedTab: GrowthTab | null;
}) {
  const [preset, setPreset] = useState<(typeof PRESETS)[number]['id']>('7d');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [applied, setApplied] = useState<{ from: string; to: string } | null>(null);
  const [tab, setTab] = useState<GrowthTab>(initialTab);
  // Follow the address (menu links, ?tab=settings after an OAuth redirect). The Setup tab removes
  // ?tab= after a redirect, so a missing parameter leaves the open tab alone.
  useEffect(() => {
    if (wantedTab) setTab(wantedTab);
  }, [wantedTab]);

  function openTab(next: GrowthTab) {
    setTab(next);
    replaceQueryParam('tab', next);
  }

  const query =
    preset === 'custom' && applied
      ? `?preset=custom&from=${applied.from}&to=${applied.to}`
      : `?preset=${preset === 'custom' ? '7d' : preset}`;
  // The open tab stays on screen while other dates load; the dates printed are the data's own.
  const { data, error, mutate } = useGrowth<Overview>(`/overview${query}`, {
    keepPreviousData: true,
  });

  if (!data) return error ? <ErrorLine error={error.message} /> : <Empty>Loading the desk…</Empty>;

  const currency = data.store.currency ?? 'INR';
  const ads = data.adsVisible;
  const adCurrency = data.adCurrency ?? data.metaCurrency ?? currency;
  const spendText = data.hasAds
    ? data.totals.spendParts.length
      ? formatMoneyParts(data.totals.spendParts)
      : money(0, adCurrency)
    : '–';
  const spendNote = !data.hasAds
    ? 'Assign on Ads page'
    : data.hasMetaAds && data.metaCurrency == null
      ? 'Different currencies, not added up'
      : [
          data.hasMetaAds
            ? `Meta ${money(data.totals.metaSpend, data.metaCurrency ?? currency)}`
            : null,
          data.hasGoogleAds
            ? data.googleError
              ? 'Google numbers are missing'
              : `Google ${money(data.totals.googleSpend, data.googleCurrency ?? currency)}`
            : null,
        ]
          .filter(Boolean)
          .join(' · ');
  const t = data.totals;
  const googleMissing = data.hasGoogleAds && Boolean(data.googleError);
  const target = data.settings.targetRoas;
  const leadObjective = data.campaigns.some((c) =>
    (c.objective ?? '').toUpperCase().includes('LEAD')
  );
  const clientType = data.client.clientType ?? null;
  const websiteMode =
    clientType === 'website' || clientType === 'leads'
      ? true
      : clientType === 'store'
        ? false
        : !data.store.connected && (leadObjective || (t.metaLeads ?? 0) > 0 || data.hasAds);
  const cpl =
    t.metaLeads && t.metaSpend && t.metaLeads > 0
      ? Math.round((t.metaSpend / t.metaLeads) * 100) / 100
      : null;
  const targetCpl = data.settings.targetCpl ?? DEFAULT_TARGET_CPL;
  const roasPct = t.roas == null ? 0 : Math.min(100, (t.roas / target) * 100);
  // CPL bar: on target when CPL is at/under goal (lower is better).
  const cplPct =
    cpl == null || targetCpl <= 0
      ? 0
      : Math.min(100, Math.max(8, (targetCpl / Math.max(cpl, 0.01)) * 100));
  const c = data.counts;

  const needs: { label: string; hot: boolean; go: GrowthTab }[] = [
    {
      label: `${c.pendingAds} ad${c.pendingAds === 1 ? '' : 's'} waiting for approval`,
      hot: c.pendingAds > 0,
      go: 'campaigns',
    },
    { label: `${c.approvedAds} approved, to build`, hot: c.approvedAds > 0, go: 'campaigns' },
    {
      label: `${c.openTasks} task${c.openTasks === 1 ? '' : 's'} open`,
      hot: c.openTasks > 0,
      go: 'today',
    },
    { label: `${c.reviewTasks} to review`, hot: c.reviewTasks > 0, go: 'review' },
    {
      label: `${c.draftBlogs} blog draft${c.draftBlogs === 1 ? '' : 's'}`,
      hot: c.draftBlogs > 0,
      go: 'blogs',
    },
  ];
  if (c.reportDue) needs.push({ label: 'Report is due', hot: true, go: 'reports' });
  if (ads && !data.hasAds)
    needs.unshift({ label: 'Link ads on Ads page', hot: true, go: 'performance' });
  else if (!data.store.connected && !websiteMode && data.hasAds) {
    needs.push({ label: 'Connect Shopify (optional)', hot: false, go: 'settings' });
  }

  const badge: Partial<Record<GrowthTab, number>> = {
    today: c.openTasks,
    review: c.reviewTasks,
    campaigns: c.pendingAds,
    blogs: c.draftBlogs,
  };
  const usingShopifyRoas = data.store.connected && t.shopifyRoas != null;

  return (
    <div className="space-y-4">
      <div className="border-border bg-surface flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3">
        <div className="flex flex-wrap items-center gap-1">
          {PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              aria-pressed={preset === p.id}
              onClick={() => setPreset(p.id)}
              className={cn(
                'rounded-full px-3 py-1 text-sm',
                preset === p.id
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:bg-surface-muted'
              )}
            >
              {p.label}
            </button>
          ))}
        </div>
        {preset === 'custom' && (
          <div className="flex items-center gap-2">
            <Input
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              className="h-8 w-40"
              aria-label="From date"
            />
            <span className="text-muted-foreground text-sm">to</span>
            <Input
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className="h-8 w-40"
              aria-label="To date"
            />
            <Button size="sm" disabled={!from || !to} onClick={() => setApplied({ from, to })}>
              Apply
            </Button>
          </div>
        )}
        <span className="text-muted-foreground text-sm">
          {data.range.from} to {data.range.to}
        </span>
        {error && <ErrorLine error={error.message} />}
      </div>

      <section className="grid gap-5 rounded-2xl bg-gradient-to-br from-[#3d2163] to-[#7a3f8f] p-5 text-white md:grid-cols-[1.1fr_1.4fr]">
        <div>
          {!ads ? (
            <p className="text-sm text-white/75">{ADS_HIDDEN}</p>
          ) : websiteMode ? (
            <>
              <div className="text-xs font-semibold tracking-wider text-white/70 uppercase">
                Cost per lead vs target ({money(targetCpl, adCurrency)})
              </div>
              <div className="mt-1 text-5xl font-bold tabular-nums">
                {cpl != null ? money(cpl, adCurrency) : '—'}
              </div>
              <div className="relative mt-3 mb-1 h-3 rounded-full bg-white/20">
                <i
                  className="absolute inset-y-0 left-0 rounded-full bg-white"
                  style={{ width: `${cplPct}%`, minWidth: 4 }}
                />
              </div>
              <div className="text-xs text-white/75">
                {cpl != null
                  ? `Website / lead desk · Meta spend ÷ leads.${t.spend != null ? ` Spend ${spendText}.` : ''} ${
                      cpl <= targetCpl
                        ? 'On or under target.'
                        : 'Above target — check ads and form quality.'
                    }`
                  : !data.hasAds
                    ? 'Assign a Meta or Google ad account on the Ads page.'
                    : data.hasMetaAds && data.metaCurrency == null
                      ? 'The ad accounts are in different currencies, so there is no single cost per lead.'
                      : 'Waiting for Meta leads in this date range. Open Performance after the next ads sync.'}
              </div>
            </>
          ) : (
            <>
              <div className="text-xs font-semibold tracking-wider text-white/70 uppercase">
                {usingShopifyRoas ? 'Shopify ROAS' : 'Ads ROAS'} vs target ({target}x)
              </div>
              <div className="mt-1 text-5xl font-bold tabular-nums">{times(t.roas)}</div>
              <div className="relative mt-3 mb-1 h-3 rounded-full bg-white/20">
                <i
                  className="absolute inset-y-0 left-0 rounded-full bg-white"
                  style={{ width: `${roasPct}%`, minWidth: 4 }}
                />
              </div>
              <div className="text-xs text-white/75">
                {t.roas != null
                  ? usingShopifyRoas
                    ? `Shopify sales ÷ ad spend (Meta${data.hasGoogleAds && !googleMissing ? ' + Google' : ''})${t.roasFrom ? `, counted from ${dayLabel(t.roasFrom)}, the first day with both` : ''}.${t.metaRoas != null ? ` Meta-reported: ${times(t.metaRoas)}.` : ''}`
                    : `Meta purchase value ÷ Meta spend.${t.metaSpend != null ? ` Spend ${money(t.metaSpend, adCurrency)}.` : ''}`
                  : !data.hasAds
                    ? 'Assign a Meta or Google ad account on the Ads page — Growth works for every website client.'
                    : data.adCurrency == null ||
                        (data.store.connected && data.adCurrency !== currency)
                      ? 'Sales and ad spend are in different currencies, so there is no ROAS.'
                      : t.spend != null && t.spend > 0
                        ? 'Spend is in; Meta has no purchase value yet for these dates.'
                        : 'No ad spend for these dates yet. Open Performance after the next ads sync.'}
              </div>
            </>
          )}
          {ads && googleMissing && (
            <p className="mt-2 text-xs font-semibold">
              Google Ads numbers are missing, so ad spend is too low
              {websiteMode ? '' : ' and ROAS can look too high'}. See Performance.
            </p>
          )}
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {websiteMode ? (
            <>
              {ads && (
                <Stat
                  label="Leads"
                  value={count(t.metaLeads)}
                  note={
                    t.googleConversions
                      ? `Google conv. ${count(t.googleConversions)}`
                      : 'From Meta ads'
                  }
                />
              )}
              {ads && (
                <Stat
                  label="CPL"
                  value={cpl != null ? money(cpl, adCurrency) : '—'}
                  note={`Target ${money(targetCpl, adCurrency)}`}
                />
              )}
              {ads && <Stat label="Ad spend" value={spendText} note={spendNote} />}
              {ads && (
                <Stat
                  label="Form / pixel"
                  value={count(t.metaPurchases)}
                  note={t.metaPurchases ? 'Rare on lead ads' : 'Purchases N/A for lead ads'}
                />
              )}
              <Stat
                label="Sessions"
                value={count(t.sessions)}
                note={t.sessions ? 'From GA4' : 'Connect GA4 in Setup'}
              />
              <Stat label="Mode" value="Website" note="Shopify not required" />
            </>
          ) : (
            <>
              <Stat
                label="Sales"
                value={money(t.sales, currency)}
                note={data.store.connected ? 'Shopify' : 'Shopify optional'}
              />
              {ads && <Stat label="Ad spend" value={spendText} note={spendNote} />}
              <Stat
                label="Orders"
                value={count(t.orders)}
                note={
                  t.aov != null
                    ? `AOV ${money(t.aov, currency)}`
                    : data.store.connected
                      ? ''
                      : 'Shopify optional'
                }
              />
              <Stat
                label="Sessions"
                value={count(t.sessions)}
                note={
                  t.sessions
                    ? `Order rate ${pct(t.orders, t.sessions)}`
                    : data.store.connected
                      ? 'Needs read_reports'
                      : 'Shopify / GA4 optional'
                }
              />
              {ads && (
                <Stat
                  label="Leads"
                  value={count(t.metaLeads)}
                  note={
                    t.metaLeads && t.metaSpend
                      ? `CPL ${money(t.metaSpend / t.metaLeads, adCurrency)}`
                      : t.googleConversions
                        ? `Google conv. ${count(t.googleConversions)}`
                        : 'From Meta ads'
                  }
                />
              )}
              {ads && (
                <Stat
                  label="Meta purchases"
                  value={count(t.metaPurchases)}
                  note={
                    t.metaPurchases
                      ? `CPP ${money(t.metaSpend == null ? null : t.metaSpend / t.metaPurchases, adCurrency)}`
                      : t.metaRevenue
                        ? `Revenue ${money(t.metaRevenue, adCurrency)}`
                        : 'Pixel purchases'
                  }
                />
              )}
            </>
          )}
        </div>
        <div className="flex flex-wrap gap-2 md:col-span-2">
          {needs.map((n) => (
            <button
              key={n.label}
              type="button"
              onClick={() => openTab(n.go)}
              className={cn(
                'rounded-lg border px-3 py-1 text-sm',
                n.hot
                  ? 'border-white bg-white font-semibold text-[#3d2163]'
                  : 'border-white/30 bg-white/10 text-white'
              )}
            >
              {n.label}
            </button>
          ))}
          {ads && (
            <span className="self-center text-xs text-white/70">
              Daily budget {money(data.settings.dailyBudget, adCurrency)} · cap{' '}
              {money(data.settings.budgetCap, adCurrency)}
            </span>
          )}
        </div>
      </section>

      <nav
        aria-label="Desk sections"
        className="bg-background sticky top-0 z-10 -mx-1 flex gap-1 overflow-x-auto px-1 py-1"
      >
        {GROWTH_TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-pressed={tab === item.id}
            onClick={() => openTab(item.id)}
            className={cn(
              'border-border rounded-full border px-3 py-1.5 text-sm whitespace-nowrap',
              tab === item.id
                ? 'bg-foreground text-background'
                : 'bg-surface hover:bg-surface-muted'
            )}
          >
            {item.label}
            {badge[item.id] ? (
              <span className="bg-danger ml-1.5 rounded-full px-1.5 text-xs text-white">
                {badge[item.id]}
              </span>
            ) : null}
          </button>
        ))}
      </nav>

      {tab === 'today' && (
        <TodayTab
          adsVisible={ads}
          adAdvice={ads && data.settings.adAdviceEnabled}
          onChange={() => void mutate()}
        />
      )}
      {tab === 'review' && <ReviewTab onChange={() => void mutate()} />}
      {tab === 'performance' && <PerformanceTab data={data} />}
      {tab === 'campaigns' && <CampaignPlanTab onChange={() => void mutate()} />}
      {tab === 'content' && <ContentTab canReview={data.canReview} />}
      {tab === 'creators' && <CreatorsTab />}
      {tab === 'blogs' && (
        <BlogsTab onChange={() => void mutate()} storeConnected={data.store.connected} />
      )}
      {tab === 'products' && <ProductPostsTab />}
      {tab === 'reviews' && <ReviewsTab />}
      {tab === 'images' && <ImagesTab brand={data.client.name} />}
      {tab === 'website' && <WebsiteTab query={query} websiteMode={websiteMode} />}
      {tab === 'ideas' && <IdeasTab />}
      {tab === 'ask' && <IdeaBoxTab onChange={() => void mutate()} />}
      {tab === 'log' && <ChangeLogTab />}
      {tab === 'reports' && !ads && <Empty>These reports hold ad numbers. {ADS_HIDDEN}</Empty>}
      {tab === 'reports' && ads && (
        <ReportsTab
          clientName={data.client.name}
          currency={currency}
          onChange={() => void mutate()}
          nextDue={c.nextReportDue}
          due={c.reportDue}
        />
      )}
      {tab === 'settings' && (
        <SettingsTab canReview={data.canReview} onChange={() => void mutate()} />
      )}
    </div>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="min-w-0 rounded-xl bg-white/12 px-3 py-2">
      <div className="text-[11px] font-semibold tracking-wider text-white/70 uppercase">
        {label}
      </div>
      <div className="truncate text-xl font-semibold tabular-nums">{value}</div>
      <div className="truncate text-xs text-white/70">{note}</div>
    </div>
  );
}

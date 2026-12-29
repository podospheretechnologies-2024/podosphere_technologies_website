'use client';

import {
  createColumnHelper,
  createPaginatedRowModel,
  createSortedRowModel,
  columnVisibilityFeature,
  rowPaginationFeature,
  rowSelectionFeature,
  rowSortingFeature,
  tableFeatures,
  useTable,
  type RowSelectionState,
} from '@tanstack/react-table';
import {
  Calendar,
  BarChart3,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Copy,
  CreditCard,
  Folder,
  FileText,
  Gauge,
  History,
  LayoutGrid,
  Package,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  Star,
  Users,
  X,
} from 'lucide-react';
import { startTransition, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useSWRConfig } from 'swr';
import { cn } from '@/shared/lib/cn';
import { dayRangeLabel } from '@/shared/lib/day-label';
import {
  ADS_DATE_PRESETS,
  ADS_DEFAULT_STATUS_FILTER,
  adsPresetDays,
  isAdsLearning,
  matchesAdsStatusFilter,
  type AdsDatePreset,
  type AdsStatusFilter,
} from '../../config/ads';
import { useAdAudiences, useAdCatalogs } from '../../hooks/use-ads';
import { savedNoteProps } from '../../hooks/use-saved';
import { downloadAdsCsv } from '../../lib/ads-csv';
import type {
  AdAccountItem,
  AdsAdItem,
  AdsAdSetItem,
  AdsCampaignItem,
  AdsExtraMetrics,
  AdsOverview,
} from '../../types/ads';
import { AD_CREATIVE_API_ROUTE, AdCreativeDrafts } from './ad-creative-drafts';
import { AdsChangeDialog, type AdsChange, type AdsChangeRunner } from './ads-change-dialog';
import { AdsChangeLog } from './ads-change-log';
import { AdsCreateLeadCampaign } from './ads-create-lead-campaign';
import type { AdsDetailSelection } from './ads-detail-panel';
import { ADS_EXTRA_COLUMNS, extraColumnText, type AdsExtraColumnId } from './ads-extra-columns';
import { AdsLeadForms } from './ads-lead-forms';
import { AdsReportingPanel } from './ads-reporting-panel';
import { SavedNote } from './saved-note';

const META_BLUE = '#1877F2';
const META_GREEN = '#42B72A';
const ADS_PAGE_SIZE = 6;
const EMPTY_ROWS: ManagerRow[] = [];

type MetaNavKey =
  | 'overview'
  | 'campaigns'
  | 'reporting'
  | 'audiences'
  | 'catalogs'
  | 'leadforms'
  | 'changes'
  | 'settings'
  | 'billing'
  | 'events'
  | 'tools';

type ExtraFilter = 'none' | 'actions' | 'with_issues' | 'learning' | 'zero_results';

function actNumber(accountId: string) {
  return accountId.replace(/^act_/, '');
}

/** Open the matching Meta Ads Manager / Business Suite page for this ad account. */
function openMetaTool(tool: MetaNavKey | 'home' | 'help' | 'create', accountId: string) {
  const act = actNumber(accountId);
  const urls: Record<string, string> = {
    home: `https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${act}`,
    overview: `https://adsmanager.facebook.com/adsmanager/manage/account_overview?act=${act}`,
    campaigns: `https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${act}`,
    reporting: `https://adsmanager.facebook.com/adsmanager/reporting/guide?act=${act}`,
    audiences: `https://adsmanager.facebook.com/adsmanager/audiences?act=${act}`,
    catalogs: 'https://business.facebook.com/commerce',
    settings: `https://business.facebook.com/settings/ad-accounts/${accountId}`,
    billing: `https://business.facebook.com/billing_hub/payment_activity?asset_id=${act}`,
    events: 'https://business.facebook.com/events_manager2/list/pixel/',
    tools: `https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${act}&tool=COMPOSER`,
    create: `https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${act}&breakdown_regrouping=true&nav_source=no_referrer&tool=CAMPAIGN_GROUP_CREATE`,
    help: 'https://www.facebook.com/business/help',
  };
  const url = urls[tool] ?? urls.campaigns;
  window.open(url, '_blank', 'noopener,noreferrer');
}

const META_NAV: {
  key: MetaNavKey;
  label: string;
  inApp: boolean;
}[] = [
  { key: 'overview', label: 'Account overview', inApp: true },
  { key: 'campaigns', label: 'Campaigns', inApp: true },
  { key: 'reporting', label: 'Ads Reporting', inApp: true },
  { key: 'audiences', label: 'Audiences', inApp: true },
  { key: 'catalogs', label: 'Catalogs', inApp: true },
  { key: 'leadforms', label: 'Lead forms', inApp: true },
  { key: 'changes', label: 'Change log', inApp: true },
  { key: 'settings', label: 'Advertising settings', inApp: false },
  { key: 'billing', label: 'Billing and payments', inApp: false },
  { key: 'events', label: 'Events Manager', inApp: false },
  { key: 'tools', label: 'All tools', inApp: false },
];

const features = tableFeatures({
  rowSelectionFeature,
  rowSortingFeature,
  columnVisibilityFeature,
  rowPaginationFeature,
  sortedRowModel: createSortedRowModel(),
  paginatedRowModel: createPaginatedRowModel(),
});

type ManagerLevel = 'campaigns' | 'adsets' | 'ads';

type ManagerRow = {
  id: string;
  level: ManagerLevel;
  name: string;
  status: string;
  deliveryLabel: string;
  recommendations: number;
  /** Null, like the spend: these days are not saved yet. */
  results: number | null;
  resultsLabel: string;
  costPerResult: number | null;
  budgetLabel: string | null;
  budgetAmount: number | null;
  budgetType: 'daily' | 'lifetime' | null;
  spend: number | null;
  impressions: number | null;
  reach: number | null;
  clicks: number | null;
  ctr: number | null;
  cpc: number | null;
  landingPageViews: number | null;
  frequency: number | null;
  cpm: number | null;
  linkClicks: number | null;
  endsLabel: string;
  scheduleLabel: string;
  attributionLabel: string | null;
  bidStrategyLabel: string | null;
  thumbnailUrl: string | null;
  campaignId: string | null;
  adsetId: string | null;
  subtitle: string | null;
  extra: AdsExtraMetrics | null;
  /** Original entity for detail panel */
  campaign?: AdsCampaignItem;
  adset?: AdsAdSetItem;
  ad?: AdsAdItem;
};

type MetricColumnId =
  | 'delivery'
  | 'actions'
  | 'results'
  | 'costPerResult'
  | 'budget'
  | 'spend'
  | 'impressions'
  | 'reach'
  | 'ends'
  | 'schedule'
  | 'attribution'
  | 'bidStrategy'
  | 'clicks'
  | 'ctr'
  | 'cpc'
  | 'linkClicks'
  | 'cpm'
  | 'frequency'
  | 'landingPageViews'
  | AdsExtraColumnId;

const METRIC_COLUMNS: {
  id: MetricColumnId;
  label: string;
  category: 'Key metrics' | 'Supporting metrics' | 'Ad settings';
  section: string;
  defaultVisible: boolean;
  levelHint?: string;
}[] = [
  {
    id: 'delivery',
    label: 'Delivery',
    category: 'Ad settings',
    section: 'Ad settings',
    defaultVisible: true,
  },
  {
    id: 'actions',
    label: 'Actions',
    category: 'Ad settings',
    section: 'Ad settings',
    defaultVisible: false,
  },
  {
    id: 'results',
    label: 'Results',
    category: 'Key metrics',
    section: 'Results and spend',
    defaultVisible: true,
  },
  {
    id: 'costPerResult',
    label: 'Cost per result',
    category: 'Key metrics',
    section: 'Results and spend',
    defaultVisible: true,
  },
  {
    id: 'budget',
    label: 'Budget',
    category: 'Key metrics',
    section: 'Results and spend',
    defaultVisible: true,
  },
  {
    id: 'spend',
    label: 'Amount spent',
    category: 'Key metrics',
    section: 'Results and spend',
    defaultVisible: true,
  },
  {
    id: 'impressions',
    label: 'Impressions',
    category: 'Key metrics',
    section: 'Distribution',
    defaultVisible: true,
  },
  {
    id: 'reach',
    label: 'Reach',
    category: 'Key metrics',
    section: 'Distribution',
    defaultVisible: true,
  },
  {
    id: 'ends',
    label: 'Ends',
    category: 'Ad settings',
    section: 'Ad settings',
    defaultVisible: true,
  },
  {
    id: 'schedule',
    label: 'Schedule',
    category: 'Ad settings',
    section: 'Ad settings',
    defaultVisible: true,
    levelHint: 'Ad sets only',
  },
  {
    id: 'attribution',
    label: 'Attribution setting',
    category: 'Ad settings',
    section: 'Ad settings',
    defaultVisible: false,
  },
  {
    id: 'bidStrategy',
    label: 'Bid strategy',
    category: 'Ad settings',
    section: 'Ad settings',
    defaultVisible: false,
  },
  {
    id: 'clicks',
    label: 'Clicks (all)',
    category: 'Supporting metrics',
    section: 'Clicks',
    defaultVisible: false,
  },
  {
    id: 'ctr',
    label: 'CTR (all)',
    category: 'Supporting metrics',
    section: 'Clicks',
    defaultVisible: false,
  },
  {
    id: 'cpc',
    label: 'CPC (all)',
    category: 'Supporting metrics',
    section: 'Clicks',
    defaultVisible: false,
  },
  {
    id: 'linkClicks',
    label: 'Link clicks',
    category: 'Supporting metrics',
    section: 'Clicks',
    defaultVisible: false,
  },
  {
    id: 'cpm',
    label: 'CPM (cost per 1,000 impressions)',
    category: 'Key metrics',
    section: 'Distribution',
    defaultVisible: false,
  },
  {
    id: 'frequency',
    label: 'Frequency',
    category: 'Key metrics',
    section: 'Distribution',
    defaultVisible: false,
  },
  {
    id: 'landingPageViews',
    label: 'Landing page views',
    category: 'Supporting metrics',
    section: 'Traffic',
    defaultVisible: false,
  },
  ...ADS_EXTRA_COLUMNS.map((column) => ({ ...column, defaultVisible: false })),
];

type ColumnVisibilityState = Record<string, boolean>;

const DEFAULT_VISIBILITY: ColumnVisibilityState = Object.fromEntries(
  METRIC_COLUMNS.map((col) => [col.id, col.defaultVisible])
);

const CSV_VALUE: Record<MetricColumnId, (row: ManagerRow) => string | number | null> = {
  delivery: (row) => row.deliveryLabel,
  actions: (row) => row.recommendations,
  results: (row) => row.results,
  costPerResult: (row) => row.costPerResult,
  budget: (row) => row.budgetLabel ?? 'Using campaign budget',
  spend: (row) => row.spend,
  impressions: (row) => row.impressions,
  reach: (row) => row.reach,
  ends: (row) => row.endsLabel,
  schedule: (row) => row.scheduleLabel,
  attribution: (row) => row.attributionLabel,
  bidStrategy: (row) => row.bidStrategyLabel,
  clicks: (row) => row.clicks,
  ctr: (row) => row.ctr,
  cpc: (row) => row.cpc,
  linkClicks: (row) => row.linkClicks,
  cpm: (row) => row.cpm,
  frequency: (row) => row.frequency,
  landingPageViews: (row) => row.landingPageViews,
  ...(Object.fromEntries(
    ADS_EXTRA_COLUMNS.map(({ id }) => [id, (row: ManagerRow) => row.extra?.[id] ?? null])
  ) as Record<AdsExtraColumnId, (row: ManagerRow) => string | number | null>),
};

/** The Sort menu sets the same sorting as a click on the column header. */
const SORT_OPTIONS = [
  { id: 'spend', label: 'By amount spent', desc: true },
  { id: 'results', label: 'By results', desc: true },
  { id: 'delivery', label: 'By delivery', desc: false },
] as const;

const helper = createColumnHelper<typeof features, ManagerRow>();

const numberFmt = new Intl.NumberFormat('en-IN');

function money(value: number, currency: string, digits = 2) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency,
    maximumFractionDigits: digits,
  }).format(value);
}

function isActiveStatus(status: string) {
  return status === 'ACTIVE';
}

function deliveryFromStatus(status: string): string {
  if (status === 'ACTIVE') return 'Active';
  if (status === 'WITH_ISSUES') return 'With issues';
  if (status.includes('LEARNING')) return 'Learning';
  if (status.includes('PAUSED')) return 'Off';
  return status.toLowerCase().replace(/_/g, ' ');
}

function scheduleLabel(start: string | null | undefined, end: string | null | undefined): string {
  if (start && end) return `${start} – ${end}`;
  if (start) return `From ${start}`;
  if (end) return `Until ${end}`;
  return 'Ongoing';
}

/** For dates of which nothing is saved: every number is unknown, not 0. */
const withoutNumbers = (row: ManagerRow): ManagerRow => ({
  ...row,
  results: null,
  costPerResult: null,
  spend: null,
  impressions: null,
  clicks: null,
  ctr: null,
  cpc: null,
  landingPageViews: null,
});

/** Exported for its test. */
export function campaignToRow(campaign: AdsCampaignItem): ManagerRow {
  return {
    id: campaign.id,
    level: 'campaigns',
    name: campaign.name,
    status: campaign.status,
    deliveryLabel: deliveryFromStatus(campaign.status),
    recommendations: campaign.recommendations,
    results: campaign.leads,
    resultsLabel: 'Leads',
    costPerResult: campaign.costPerLead,
    budgetLabel: campaign.budgetLabel ?? 'Set on the ad sets',
    budgetAmount: campaign.budgetAmount,
    budgetType: campaign.budgetType,
    extra: campaign.extra ?? null,
    spend: campaign.spend,
    impressions: campaign.impressions,
    reach: campaign.reach,
    clicks: campaign.clicks,
    ctr: campaign.ctr,
    cpc: campaign.cpc,
    // With delivery the extra numbers know a dash (not read yet) from a real 0.
    landingPageViews: campaign.extra ? campaign.extra.landingPageViews : campaign.landingPageViews,
    frequency: campaign.frequency,
    cpm: campaign.cpm,
    linkClicks: campaign.linkClicks,
    endsLabel: campaign.endsAt ?? 'Ongoing',
    scheduleLabel: scheduleLabel(campaign.startsAt, campaign.endsAt),
    attributionLabel: campaign.attributionLabel,
    bidStrategyLabel: campaign.bidStrategyLabel,
    thumbnailUrl: null,
    campaignId: campaign.id,
    adsetId: null,
    subtitle: campaign.objective.replace(/^OUTCOME_/, '').replace(/_/g, ' '),
    campaign,
  };
}

function adsetToRow(adset: AdsAdSetItem): ManagerRow {
  return {
    id: adset.id,
    level: 'adsets',
    name: adset.name,
    status: adset.status,
    deliveryLabel: deliveryFromStatus(adset.status),
    recommendations: adset.recommendations,
    results: adset.leads,
    resultsLabel: 'Leads',
    costPerResult: adset.costPerLead,
    budgetLabel: adset.budgetLabel ?? null,
    budgetAmount: adset.budgetAmount ?? null,
    budgetType: adset.budgetType ?? null,
    extra: adset.extra ?? null,
    spend: adset.spend,
    impressions: adset.impressions,
    reach: adset.reach,
    clicks: adset.clicks,
    ctr: adset.ctr,
    cpc: adset.cpc,
    landingPageViews: adset.extra?.landingPageViews ?? null,
    frequency: adset.frequency,
    cpm: adset.cpm,
    linkClicks: adset.linkClicks,
    endsLabel: adset.endsAt ?? 'Ongoing',
    scheduleLabel: scheduleLabel(adset.startsAt, adset.endsAt),
    attributionLabel: adset.attributionLabel,
    bidStrategyLabel: adset.bidStrategyLabel,
    thumbnailUrl: null,
    campaignId: adset.campaignId,
    adsetId: adset.id,
    subtitle: adset.campaignName,
    adset,
  };
}

function adToRow(ad: AdsAdItem): ManagerRow {
  return {
    id: ad.id,
    level: 'ads',
    name: ad.name,
    status: ad.status,
    deliveryLabel: deliveryFromStatus(ad.status),
    recommendations: ad.recommendations,
    results: ad.leads,
    resultsLabel: 'Leads',
    costPerResult: ad.costPerLead,
    budgetLabel: null,
    budgetAmount: null,
    budgetType: null,
    extra: ad.extra ?? null,
    spend: ad.spend,
    impressions: ad.impressions,
    reach: ad.reach,
    clicks: ad.clicks,
    ctr: ad.ctr,
    cpc: ad.cpc,
    landingPageViews: ad.extra?.landingPageViews ?? null,
    frequency: ad.frequency,
    cpm: ad.cpm,
    linkClicks: ad.linkClicks,
    endsLabel: ad.endsAt ?? 'Ongoing',
    scheduleLabel: scheduleLabel(ad.startsAt, ad.endsAt),
    attributionLabel: ad.attributionLabel,
    bidStrategyLabel: ad.bidStrategyLabel,
    thumbnailUrl: ad.thumbnailUrl,
    campaignId: ad.campaignId,
    adsetId: ad.adsetId,
    subtitle: ad.adsetName,
    ad,
  };
}

function SortHeader({ label, sorted }: { label: string; sorted: false | 'asc' | 'desc' }) {
  return (
    <span className="inline-flex items-center gap-1">
      {label}
      <span className="inline-flex flex-col text-[9px] leading-none opacity-60">
        <span className={cn(sorted === 'asc' && 'text-[#1877F2] opacity-100')}>▲</span>
        <span className={cn('-mt-0.5', sorted === 'desc' && 'text-[#1877F2] opacity-100')}>▼</span>
      </span>
    </span>
  );
}

function ToggleSwitch({
  on,
  disabled,
  onToggle,
}: {
  on: boolean;
  disabled?: boolean;
  onToggle?: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      disabled={disabled}
      onClick={(event) => {
        event.stopPropagation();
        onToggle?.();
      }}
      className={cn(
        'relative inline-flex h-[18px] w-[34px] shrink-0 items-center rounded-full transition',
        on ? 'bg-[#1877F2]' : 'bg-[#CCD0D5]',
        disabled && 'cursor-not-allowed opacity-50'
      )}
    >
      <span
        className={cn(
          'absolute size-3.5 rounded-full bg-white shadow transition',
          on ? 'left-[16px]' : 'left-[2px]'
        )}
      />
    </button>
  );
}

function SelectionPill({ count, onClear }: { count: number; onClear: () => void }) {
  if (count <= 0) return null;
  return (
    <span
      className="ml-1.5 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold text-white"
      style={{ backgroundColor: META_BLUE }}
    >
      {count} selected
      <button
        type="button"
        aria-label="Clear selection"
        onClick={(e) => {
          e.stopPropagation();
          onClear();
        }}
        className="rounded-full p-0.5 hover:bg-white/20"
      >
        <X className="size-3" />
      </button>
    </span>
  );
}

function FilterPill({
  active,
  children,
  onClick,
}: {
  active?: boolean;
  children: ReactNode;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'inline-flex h-8 items-center gap-1.5 rounded-full border px-3.5 text-[13px] font-medium transition',
        active
          ? 'border-[#1877F2] bg-[#E7F3FF] text-[#1877F2] shadow-sm'
          : 'border-[#DADDE1] bg-white text-[#050505] hover:border-[#BEC3C9] hover:bg-[#F5F6F7]'
      )}
    >
      {children}
    </button>
  );
}

function ToolbarBtn({
  children,
  primary,
  success,
  disabled,
  onClick,
  title,
}: {
  children: ReactNode;
  primary?: boolean;
  success?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  title?: string;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      title={title}
      onClick={onClick}
      className={cn(
        'inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-[13px] font-semibold transition',
        success && 'border-transparent text-white shadow-sm hover:brightness-105',
        primary &&
          !success &&
          'border-transparent bg-[#1877F2] text-white shadow-sm hover:bg-[#166FE5]',
        !primary &&
          !success &&
          'border-[#DADDE1] bg-white text-[#050505] shadow-sm hover:border-[#BEC3C9] hover:bg-[#F5F6F7]',
        disabled && 'cursor-not-allowed opacity-40 shadow-none'
      )}
      style={success ? { backgroundColor: META_GREEN } : undefined}
    >
      {children}
    </button>
  );
}

/** A change in the More menu; when it can't be used now it says why. */
function ChangeMenuItem({
  label,
  hint,
  busy,
  onClick,
}: {
  label: string;
  hint: string | null;
  busy: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={busy || hint !== null}
      className="block w-full px-3 py-2 text-left text-[13px] hover:bg-[#F5F6F7] disabled:text-[#8A8D91] disabled:hover:bg-transparent"
      onClick={onClick}
    >
      {label}
      {hint && <span className="block text-[11px]">{hint}</span>}
    </button>
  );
}

function ColumnsModal({
  initial,
  onSave,
  onClose,
}: {
  initial: ColumnVisibilityState;
  onSave: (next: ColumnVisibilityState) => void;
  onClose: () => void;
}) {
  // The ticks stay in the dialog until Save, so Cancel leaves the table as it was.
  const [visibility, onChange] = useState(initial);
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<'Key metrics' | 'Supporting metrics' | 'Ad settings'>(
    'Key metrics'
  );
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const tabs = ['Key metrics', 'Supporting metrics', 'Ad settings'] as const;
  const filtered = METRIC_COLUMNS.filter((col) => {
    const q = search.trim().toLowerCase();
    if (q && !col.label.toLowerCase().includes(q)) return false;
    if (search.trim()) return true;
    return col.category === tab;
  });

  const sections = filtered.reduce<Record<string, typeof METRIC_COLUMNS>>((acc, col) => {
    (acc[col.section] ??= []).push(col);
    return acc;
  }, {});

  const selectedCount = METRIC_COLUMNS.filter((col) => visibility[col.id] !== false).length;
  const orderedSelected = METRIC_COLUMNS.filter((col) => visibility[col.id] !== false);

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/45 p-4">
      <div
        role="dialog"
        aria-label="Customise columns"
        className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-lg bg-white shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-[#DADDE1] px-4 py-3">
          <h2 className="text-[17px] font-semibold text-[#050505]">Customise columns</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 hover:bg-[#F5F6F7]"
            aria-label="Close"
          >
            <X className="size-5 text-[#65676B]" />
          </button>
        </div>

        <div className="border-b border-[#DADDE1] px-4 py-3">
          <label className="relative block">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-[#8A8D91]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search for metrics or column settings"
              className="h-9 w-full rounded-md border border-[#DADDE1] bg-white pr-3 pl-9 text-sm text-[#050505] outline-none focus:border-[#1877F2]"
            />
          </label>
          <div className="mt-3 flex flex-wrap items-center gap-1">
            {tabs.map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => setTab(item)}
                className={cn(
                  'rounded-md px-2.5 py-1.5 text-[13px] font-medium',
                  tab === item ? 'bg-[#E7F3FF] text-[#1877F2]' : 'text-[#65676B] hover:bg-[#F5F6F7]'
                )}
              >
                {item}
              </button>
            ))}
          </div>
        </div>

        <div className="flex min-h-0 flex-1">
          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            {Object.entries(sections).map(([section, cols]) => {
              const isCollapsed = collapsed[section];
              const sectionSelected = cols.filter((c) => visibility[c.id] !== false).length;
              return (
                <div
                  key={section}
                  className="mb-3 overflow-hidden rounded-md border border-[#E4E6EB]"
                >
                  <button
                    type="button"
                    onClick={() => setCollapsed((c) => ({ ...c, [section]: !c[section] }))}
                    className="flex w-full items-center justify-between bg-[#E7F3FF] px-3 py-2 text-left text-[13px] font-semibold text-[#050505]"
                  >
                    <span>
                      {section}
                      {sectionSelected > 0 && (
                        <span className="ml-2 text-[12px] font-medium text-[#1877F2]">
                          {sectionSelected} selected
                        </span>
                      )}
                    </span>
                    <ChevronDown
                      className={cn(
                        'size-4 text-[#65676B] transition',
                        isCollapsed && '-rotate-90'
                      )}
                    />
                  </button>
                  {!isCollapsed && (
                    <div className="grid grid-cols-1 gap-0.5 bg-white p-2 sm:grid-cols-2">
                      {cols.map((col) => {
                        const checked = visibility[col.id] !== false;
                        return (
                          <label
                            key={col.id}
                            className="flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-[13px] text-[#050505] hover:bg-[#F5F6F7]"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => onChange({ ...visibility, [col.id]: !checked })}
                              className="mt-0.5 size-4 accent-[#1877F2]"
                            />
                            <span>
                              {col.label}
                              {col.levelHint && (
                                <span className="mt-0.5 block text-[11px] text-[#8A8D91]">
                                  {col.levelHint}
                                </span>
                              )}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <aside className="hidden w-72 shrink-0 border-l border-[#DADDE1] bg-[#F7F8FA] md:flex md:flex-col">
            <div className="border-b border-[#DADDE1] px-3 py-2.5">
              <p className="text-[13px] font-semibold text-[#050505]">
                {selectedCount} columns selected
              </p>
            </div>
            <ul className="min-h-0 flex-1 overflow-y-auto p-2">
              {orderedSelected.map((col) => (
                <li
                  key={col.id}
                  className="mb-1 flex items-center gap-2 rounded-md border border-[#E4E6EB] bg-white px-2 py-1.5 text-[12px] text-[#050505]"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{col.label}</span>
                    {col.levelHint && (
                      <span className="block text-[10px] text-[#8A8D91]">{col.levelHint}</span>
                    )}
                  </span>
                  <button
                    type="button"
                    aria-label={`Remove ${col.label}`}
                    onClick={() => onChange({ ...visibility, [col.id]: false })}
                    className="rounded p-0.5 hover:bg-[#F5F6F7]"
                  >
                    <X className="size-3.5 text-[#8A8D91]" />
                  </button>
                </li>
              ))}
            </ul>
          </aside>
        </div>

        <div className="flex justify-end gap-2 border-t border-[#DADDE1] px-4 py-3">
          <button
            type="button"
            onClick={onClose}
            className="h-9 rounded-md border border-[#DADDE1] bg-white px-4 text-[13px] font-semibold text-[#050505] hover:bg-[#F5F6F7]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onSave(visibility)}
            className="h-9 rounded-md px-4 text-[13px] font-semibold text-white"
            style={{ backgroundColor: META_BLUE }}
          >
            Save
          </button>
        </div>
      </div>
    </div>
  );
}

function DateRangeMenu({
  shown,
  datePreset,
  since,
  until,
  onSelectPreset,
  onSince,
  onUntil,
}: {
  /** First and last day of the numbers on the page. */
  shown: { since: string; until: string; datePreset: AdsDatePreset | null };
  datePreset: AdsDatePreset;
  since: string;
  until: string;
  onSelectPreset: (value: AdsDatePreset) => void;
  onSince: (value: string) => void;
  onUntil: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const customReady = Boolean(since && until && since <= until);
  const dates = dayRangeLabel(shown.since, shown.until);
  const label = shown.datePreset ? `Last ${adsPresetDays(shown.datePreset)} days: ${dates}` : dates;

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#DADDE1] bg-white px-3 text-[13px] font-semibold text-[#050505] shadow-sm hover:border-[#BEC3C9] hover:bg-[#F5F6F7]"
      >
        <Calendar className="size-3.5 text-[#65676B]" />
        {label}
        <ChevronDown className="size-3.5 text-[#65676B]" />
      </button>
      {open && (
        <>
          <button
            type="button"
            className="fixed inset-0 z-40 cursor-default"
            aria-label="Close date menu"
            onClick={() => setOpen(false)}
          />
          <div className="absolute top-full right-0 z-50 mt-1 w-72 rounded-lg border border-[#DADDE1] bg-white p-3 shadow-xl">
            <p className="mb-2 text-[11px] font-semibold tracking-wide text-[#65676B] uppercase">
              Presets
            </p>
            <div className="flex flex-wrap gap-1.5">
              {ADS_DATE_PRESETS.map((preset) => (
                <button
                  key={preset.value}
                  type="button"
                  onClick={() => {
                    onSelectPreset(preset.value);
                    setOpen(false);
                  }}
                  className={cn(
                    'rounded-full px-2.5 py-1 text-[12px] font-medium',
                    !customReady && datePreset === preset.value
                      ? 'bg-[#E7F3FF] text-[#1877F2]'
                      : 'bg-[#F5F6F7] text-[#050505] hover:bg-[#E4E6EB]'
                  )}
                >
                  {preset.label}
                </button>
              ))}
            </div>
            <p className="mt-3 mb-2 text-[11px] font-semibold tracking-wide text-[#65676B] uppercase">
              Custom range
            </p>
            <div className="grid grid-cols-2 gap-2">
              <label className="text-[11px] text-[#65676B]">
                From
                <input
                  type="date"
                  value={since}
                  max={until || undefined}
                  onChange={(e) => onSince(e.target.value)}
                  className="mt-1 h-8 w-full rounded border border-[#DADDE1] px-2 text-[12px] text-[#050505]"
                />
              </label>
              <label className="text-[11px] text-[#65676B]">
                To
                <input
                  type="date"
                  value={until}
                  min={since || undefined}
                  onChange={(e) => onUntil(e.target.value)}
                  className="mt-1 h-8 w-full rounded border border-[#DADDE1] px-2 text-[12px] text-[#050505]"
                />
              </label>
            </div>
            {since && until && since > until && (
              <p className="mt-2 text-[12px] text-[#DC2626]">
                The first day is after the last day.
              </p>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function subtypeLabel(subtype: string): string {
  return subtype
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function sizeRangeLabel(lower: number | null, upper: number | null): string {
  if (lower == null && upper == null) return '—';
  if (lower != null && upper != null && lower !== upper) {
    return `${numberFmt.format(lower)}–${numberFmt.format(upper)}`;
  }
  return numberFmt.format(upper ?? lower ?? 0);
}

function PanelHeader({
  title,
  description,
  onBack,
  onOpenInMeta,
}: {
  title: string;
  description: string;
  onBack: () => void;
  onOpenInMeta: () => void;
}) {
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
      <div>
        <h2 className="text-[17px] font-bold text-[#050505]">{title}</h2>
        <p className="text-[13px] text-[#65676B]">{description}</p>
      </div>
      <div className="flex gap-2">
        <ToolbarBtn onClick={onBack}>View campaigns</ToolbarBtn>
        <ToolbarBtn primary onClick={onOpenInMeta}>
          Open in Meta ↗
        </ToolbarBtn>
      </div>
    </div>
  );
}

function AudiencesPanel({
  accountId,
  accountName,
  onBack,
}: {
  accountId: string;
  accountName: string;
  onBack: () => void;
}) {
  const saved = useAdAudiences(accountId);
  const { data, isLoading } = saved;
  // An error beside numbers stands in the line under the title.
  const error = data ? undefined : saved.error;
  const audiences = data?.audiences ?? [];

  return (
    <div className="flex-1 overflow-auto bg-[#F0F2F5] p-4">
      <PanelHeader
        title="Custom audiences"
        description={`Saved and lookalike audiences on ${accountName} (${actNumber(accountId)}).`}
        onBack={onBack}
        onOpenInMeta={() => openMetaTool('audiences', accountId)}
      />
      {data && <SavedNote {...savedNoteProps(saved)} className="mb-3" />}
      {isLoading && (
        <div className="rounded-lg border border-[#DADDE1] bg-white p-6 text-[13px] text-[#65676B]">
          Loading audiences…
        </div>
      )}
      {error && (
        <div className="rounded-lg border border-[#DADDE1] bg-white p-6 text-[13px] text-[#DC2626]">
          {error.message}
        </div>
      )}
      {data && audiences.length === 0 && (
        <div className="rounded-lg border border-[#DADDE1] bg-white p-6 text-[13px] text-[#65676B]">
          No custom audiences on this ad account, or the system user cannot read them yet.
        </div>
      )}
      {audiences.length > 0 && (
        <div className="overflow-hidden rounded-lg border border-[#DADDE1] bg-white shadow-sm">
          <table className="w-full text-left text-[13px]">
            <thead className="bg-[#F5F6F7] text-[11px] font-semibold tracking-wide text-[#65676B] uppercase">
              <tr>
                <th className="px-4 py-2.5">Name</th>
                <th className="px-4 py-2.5">Type</th>
                <th className="px-4 py-2.5 text-right">Size</th>
                <th className="px-4 py-2.5">Availability</th>
                <th className="px-4 py-2.5">Delivery</th>
              </tr>
            </thead>
            <tbody>
              {audiences.map((audience) => (
                <tr key={audience.id} className="border-t border-[#DADDE1]">
                  <td className="px-4 py-2.5 font-medium text-[#050505]">{audience.name}</td>
                  <td className="px-4 py-2.5 text-[#65676B]">{subtypeLabel(audience.subtype)}</td>
                  <td className="px-4 py-2.5 text-right text-[#050505] tabular-nums">
                    {sizeRangeLabel(audience.sizeLower, audience.sizeUpper)}
                  </td>
                  <td className="px-4 py-2.5 text-[#65676B]">{audience.operationStatus ?? '—'}</td>
                  <td className="px-4 py-2.5 text-[#65676B]">{audience.deliveryStatus ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function CatalogsPanel({
  accountId,
  accountName,
  onBack,
}: {
  accountId: string;
  accountName: string;
  onBack: () => void;
}) {
  const saved = useAdCatalogs(accountId);
  const { data, isLoading } = saved;
  const error = data ? undefined : saved.error;
  const catalogs = data?.catalogs ?? [];

  return (
    <div className="flex-1 overflow-auto bg-[#F0F2F5] p-4">
      <PanelHeader
        title="Catalogs"
        description={`Product catalogs owned by ${data?.businessName ?? accountName}'s business, with product sets and basic health.`}
        onBack={onBack}
        onOpenInMeta={() => {
          const url = data?.businessId
            ? `https://business.facebook.com/latest/product_catalogs?business_id=${data.businessId}`
            : 'https://business.facebook.com/commerce';
          window.open(url, '_blank', 'noopener,noreferrer');
        }}
      />
      {data && <SavedNote {...savedNoteProps(saved)} className="mb-3" />}
      {isLoading && (
        <div className="rounded-lg border border-[#DADDE1] bg-white p-6 text-[13px] text-[#65676B]">
          Loading catalogs…
        </div>
      )}
      {error && (
        <div className="rounded-lg border border-[#DADDE1] bg-white p-6 text-[13px] text-[#DC2626]">
          {error.message}
        </div>
      )}
      {data && !data.businessId && (
        <div className="rounded-lg border border-[#DADDE1] bg-white p-6 text-[13px] text-[#65676B]">
          This ad account has no Business Manager attached, or the system user cannot see it.
        </div>
      )}
      {data?.businessId && catalogs.length === 0 && (
        <div className="rounded-lg border border-[#DADDE1] bg-white p-6 text-[13px] text-[#65676B]">
          No catalogs owned by this business.
        </div>
      )}
      {catalogs.length > 0 && (
        <div className="space-y-3">
          {catalogs.map((catalog) => {
            const noProducts = catalog.productCount === 0;
            return (
              <div
                key={catalog.id}
                className="overflow-hidden rounded-lg border border-[#DADDE1] bg-white shadow-sm"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#DADDE1] px-4 py-3">
                  <div>
                    <p className="text-[14px] font-semibold text-[#050505]">{catalog.name}</p>
                    <p className="text-[12px] text-[#65676B]">
                      {catalog.vertical ? subtypeLabel(catalog.vertical) : 'Catalog'} · {catalog.id}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={cn(
                        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-medium',
                        noProducts ? 'bg-[#FDEDED] text-[#DC2626]' : 'bg-[#E7F3FF] text-[#1877F2]'
                      )}
                    >
                      {noProducts
                        ? 'No products — check feed'
                        : catalog.productCount == null
                          ? 'Number of products not known'
                          : `${numberFmt.format(catalog.productCount)} products`}
                    </span>
                    <span className="text-[12px] text-[#65676B]">
                      {catalog.feedCount == null
                        ? ''
                        : `${numberFmt.format(catalog.feedCount)} feed${catalog.feedCount === 1 ? '' : 's'}`}
                    </span>
                  </div>
                </div>
                {catalog.productSets.length > 0 ? (
                  <ul className="divide-y divide-[#F0F2F5]">
                    {catalog.productSets.map((set) => (
                      <li
                        key={set.id}
                        className="flex items-center justify-between px-4 py-2 text-[13px]"
                      >
                        <span className="text-[#050505]">{set.name}</span>
                        <span className="text-[#65676B] tabular-nums">
                          {set.productCount == null
                            ? '—'
                            : `${numberFmt.format(set.productCount)} products`}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="px-4 py-3 text-[12px] text-[#65676B]">
                    No product sets in this catalog yet.
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function AdsManager({
  data,
  accounts,
  accountId,
  onAccountChange,
  datePreset,
  since,
  until,
  onSelectPreset,
  onSince,
  onUntil,
  onSelectDetail,
  onRefresh,
  onChanged,
  canChangeStatus,
  isRefreshing = false,
  refreshError = null,
}: {
  data: AdsOverview;
  accounts: AdAccountItem[];
  accountId: string;
  onAccountChange: (id: string) => void;
  datePreset: AdsDatePreset;
  since: string;
  until: string;
  onSelectPreset: (value: AdsDatePreset) => void;
  onSince: (value: string) => void;
  onUntil: (value: string) => void;
  onSelectDetail: (selection: AdsDetailSelection) => void;
  onRefresh?: () => void;
  /** After a change in Meta: look at the saved numbers again, without asking Meta for all of them. */
  onChanged?: () => void;
  /** OWNER/ADMIN: pause and turn on. Without it the page is view only. */
  canChangeStatus: boolean;
  isRefreshing?: boolean;
  /** Why the last Refresh did not work. */
  refreshError?: string | null;
}) {
  const currency = data.account.currency;
  const [level, setLevel] = useState<ManagerLevel>('campaigns');
  const [shellView, setShellView] = useState<
    'campaigns' | 'overview' | 'audiences' | 'catalogs' | 'reporting' | 'leadforms' | 'changes'
  >('campaigns');
  const [statusBusy, setStatusBusy] = useState(false);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<AdsStatusFilter>(ADS_DEFAULT_STATUS_FILTER);
  const [extraFilter, setExtraFilter] = useState<ExtraFilter>('none');
  const [seeMoreOpen, setSeeMoreOpen] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [sortOpen, setSortOpen] = useState(false);
  const [createViewOpen, setCreateViewOpen] = useState(false);
  const [viewNotice, setViewNotice] = useState<string | null>(null);
  const { mutate } = useSWRConfig();
  const [selectedCampaignIds, setSelectedCampaignIds] = useState<string[]>([]);
  const [selectedAdSetIds, setSelectedAdSetIds] = useState<string[]>([]);
  const [selectedAdIds, setSelectedAdIds] = useState<string[]>([]);
  const [visibility, setVisibility] = useState<ColumnVisibilityState>(DEFAULT_VISIBILITY);
  const [columnsOpen, setColumnsOpen] = useState(false);
  const [hadDeliveryOnly, setHadDeliveryOnly] = useState(false);
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
  const [sorting, setSorting] = useState([{ id: 'spend', desc: true }]);
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: ADS_PAGE_SIZE });
  const [creativeBusy, setCreativeBusy] = useState(false);
  /** The change that waits for a yes. */
  const [change, setChange] = useState<AdsChange | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  async function runCreativeHelper() {
    if (creativeBusy) return;
    const adSetId = selectedAdSetIds[0] ?? null;
    const adSet = adSetId ? data.adSets.find((item) => item.id === adSetId) : undefined;
    setCreativeBusy(true);
    setViewNotice('Generating AI creatives…');
    try {
      const res = await fetch(AD_CREATIVE_API_ROUTE, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          adAccountId: accountId,
          adSetId: adSet?.id,
          adSetName: adSet?.name,
          campaignName: adSet?.campaignName ?? undefined,
          includeImagePrompt: true,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
        draft?: { variations?: unknown[] };
      };
      if (!res.ok) {
        throw new Error(json.error ?? json.message ?? 'Could not generate creatives');
      }
      const count = json.draft?.variations?.length ?? 3;
      void mutate((key) => Array.isArray(key) && key[0] === AD_CREATIVE_API_ROUTE);
      startTransition(() => {
        setViewNotice(
          `${count} draft creatives${adSet ? ` for ${adSet.name}` : ''} are under "AI ad drafts" below. Not published.`
        );
      });
    } catch (error) {
      startTransition(() => {
        setViewNotice(error instanceof Error ? error.message : 'Could not generate creatives');
      });
    } finally {
      setCreativeBusy(false);
    }
  }

  function goCampaigns() {
    setShellView('campaigns');
  }

  function goOverview() {
    setShellView('overview');
  }

  function goAudiences() {
    setShellView('audiences');
  }

  function goCatalogs() {
    setShellView('catalogs');
  }

  function goReporting() {
    setShellView('reporting');
  }

  function entityKind(): 'campaign' | 'adset' | 'ad' {
    return level === 'campaigns' ? 'campaign' : level === 'adsets' ? 'adset' : 'ad';
  }

  function selectedIds() {
    return level === 'campaigns'
      ? selectedCampaignIds
      : level === 'adsets'
        ? selectedAdSetIds
        : selectedAdIds;
  }

  /** Pause, turn on, and every other change in Meta: only the dialog that asked calls this. */
  const runChange: AdsChangeRunner = async (work) => {
    if (statusBusy) throw new Error('Another change is still running. Wait a moment.');
    setStatusBusy(true);
    try {
      setViewNotice(await work());
    } catch (error) {
      setViewNotice(error instanceof Error ? error.message : 'Could not change this in Meta');
      throw error;
    } finally {
      setStatusBusy(false);
      // Also after a failure: a part may be in place, or Meta has another value than this page.
      onChanged?.();
      void mutate(
        (key) => Array.isArray(key) && String(key[0]).endsWith(`${accountId}/change-log`)
      );
    }
  };

  function askStatus(ids: string[], status: 'ACTIVE' | 'PAUSED') {
    // From all rows, not only the filtered ones: a hidden one can still be selected.
    const all =
      level === 'campaigns' ? data.campaigns : level === 'adsets' ? data.adSets : data.ads;
    const names = ids.map((id) => all.find((item) => item.id === id)?.name ?? id);
    if (ids.length) setChange({ type: 'status', kind: entityKind(), ids, names, status });
  }

  function handleNav(key: MetaNavKey) {
    if (key === 'campaigns') {
      goCampaigns();
      return;
    }
    if (key === 'overview') {
      goOverview();
      return;
    }
    if (key === 'audiences') {
      goAudiences();
      return;
    }
    if (key === 'catalogs') {
      goCatalogs();
      return;
    }
    if (key === 'reporting') {
      goReporting();
      return;
    }
    if (key === 'leadforms' || key === 'changes') {
      setShellView(key);
      return;
    }
    openMetaTool(key, accountId);
  }

  function clearExtraFilters() {
    setExtraFilter('none');
    setHadDeliveryOnly(false);
    setStatusFilter('all');
  }

  const filteredCampaigns = useMemo(() => {
    return data.campaigns.filter((c) => {
      if (!matchesAdsStatusFilter(c.status, statusFilter)) return false;
      if (hadDeliveryOnly && c.impressions <= 0 && c.spend <= 0) return false;
      if (search && !c.name.toLowerCase().includes(search.toLowerCase())) return false;
      if (extraFilter === 'actions' && c.recommendations <= 0) return false;
      if (extraFilter === 'with_issues' && c.status !== 'WITH_ISSUES') return false;
      if (extraFilter === 'learning' && !isAdsLearning(c)) return false;
      if (extraFilter === 'zero_results' && c.leads > 0) return false;
      return true;
    });
  }, [data.campaigns, statusFilter, hadDeliveryOnly, search, extraFilter]);

  const filteredAdSets = useMemo(() => {
    return data.adSets.filter((a) => {
      if (!matchesAdsStatusFilter(a.status, statusFilter)) return false;
      if (
        selectedCampaignIds.length > 0 &&
        (!a.campaignId || !selectedCampaignIds.includes(a.campaignId))
      ) {
        return false;
      }
      if (hadDeliveryOnly && a.spend <= 0) return false;
      if (search && !a.name.toLowerCase().includes(search.toLowerCase())) return false;
      if (extraFilter === 'actions' && a.recommendations <= 0) return false;
      if (extraFilter === 'with_issues' && a.status !== 'WITH_ISSUES') return false;
      if (extraFilter === 'learning' && !isAdsLearning(a)) return false;
      if (extraFilter === 'zero_results' && a.leads > 0) return false;
      return true;
    });
  }, [data.adSets, statusFilter, selectedCampaignIds, hadDeliveryOnly, search, extraFilter]);

  const filteredAds = useMemo(() => {
    return data.ads.filter((ad) => {
      if (!matchesAdsStatusFilter(ad.status, statusFilter)) return false;
      if (selectedAdSetIds.length > 0) {
        if (!ad.adsetId || !selectedAdSetIds.includes(ad.adsetId)) return false;
      } else if (selectedCampaignIds.length > 0) {
        if (!ad.campaignId || !selectedCampaignIds.includes(ad.campaignId)) return false;
      }
      if (hadDeliveryOnly && ad.impressions <= 0 && ad.spend <= 0) return false;
      if (search && !ad.name.toLowerCase().includes(search.toLowerCase())) return false;
      if (extraFilter === 'actions' && ad.recommendations <= 0) return false;
      if (extraFilter === 'with_issues' && ad.status !== 'WITH_ISSUES') return false;
      if (extraFilter === 'learning' && !isAdsLearning(ad)) return false;
      if (extraFilter === 'zero_results' && ad.leads > 0) return false;
      return true;
    });
  }, [
    data.ads,
    statusFilter,
    selectedAdSetIds,
    selectedCampaignIds,
    hadDeliveryOnly,
    search,
    extraFilter,
  ]);

  const rows = useMemo<ManagerRow[]>(() => {
    const shown =
      level === 'campaigns'
        ? filteredCampaigns.map(campaignToRow)
        : level === 'adsets'
          ? filteredAdSets.map(adsetToRow)
          : filteredAds.map(adToRow);
    return data.notSaved ? shown.map(withoutNumbers) : shown;
  }, [level, filteredCampaigns, filteredAdSets, filteredAds, data.notSaved]);

  // Sync rowSelection from level-specific selections when tab/data changes
  useEffect(() => {
    const ids =
      level === 'campaigns'
        ? selectedCampaignIds
        : level === 'adsets'
          ? selectedAdSetIds
          : selectedAdIds;
    const next: RowSelectionState = {};
    for (const id of ids) next[id] = true;
    setRowSelection(next);
    setPagination((p) => ({ ...p, pageIndex: 0 }));
  }, [level, selectedCampaignIds, selectedAdSetIds, selectedAdIds, rows.length]);

  const columns = useMemo(() => {
    return helper.columns([
      helper.display({
        id: 'select',
        header: ({ table }) => (
          <input
            type="checkbox"
            checked={table.getIsAllPageRowsSelected()}
            ref={(el) => {
              if (el) el.indeterminate = table.getIsSomePageRowsSelected();
            }}
            onChange={table.getToggleAllPageRowsSelectedHandler()}
            aria-label="Select all"
            className="size-3.5 accent-[#1877F2]"
          />
        ),
        cell: ({ row }) => (
          <input
            type="checkbox"
            checked={row.getIsSelected()}
            onChange={row.getToggleSelectedHandler()}
            onClick={(e) => e.stopPropagation()}
            aria-label={`Select ${row.original.name}`}
            className="size-3.5 accent-[#1877F2]"
          />
        ),
        enableSorting: false,
        enableHiding: false,
      }),
      helper.display({
        id: 'toggle',
        header: () => <span className="text-[11px]">Off/On</span>,
        cell: ({ row }) => (
          <ToggleSwitch
            on={isActiveStatus(row.original.status)}
            disabled={!canChangeStatus || statusBusy}
            onToggle={() =>
              askStatus(
                [row.original.id],
                isActiveStatus(row.original.status) ? 'PAUSED' : 'ACTIVE'
              )
            }
          />
        ),
        enableSorting: false,
        enableHiding: false,
      }),
      helper.accessor('name', {
        id: 'name',
        header: ({ column }) => (
          <SortHeader
            label={level === 'campaigns' ? 'Campaign' : level === 'adsets' ? 'Ad set' : 'Ad'}
            sorted={column.getIsSorted()}
          />
        ),
        cell: ({ row }) => (
          <div className="flex min-w-0 items-center gap-2">
            {level === 'ads' && (
              <div className="size-9 shrink-0 overflow-hidden rounded-md border border-[#DADDE1] bg-[#F0F2F5] shadow-sm">
                {row.original.thumbnailUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={row.original.thumbnailUrl} alt="" className="size-full object-cover" />
                ) : (
                  <div className="flex size-full items-center justify-center text-[10px] font-semibold text-[#8A8D91]">
                    Ad
                  </div>
                )}
              </div>
            )}
            <div className="min-w-0">
              <button
                type="button"
                className="block max-w-[240px] truncate text-left text-[13px] font-medium text-[#1877F2] hover:underline"
                onClick={(e) => {
                  e.stopPropagation();
                  openDetail(row.original);
                }}
              >
                {row.original.name}
              </button>
              {row.original.subtitle && (
                <p className="max-w-[240px] truncate text-[11px] text-[#65676B]">
                  {row.original.subtitle}
                </p>
              )}
            </div>
          </div>
        ),
        enableHiding: false,
      }),
      helper.accessor('deliveryLabel', {
        id: 'delivery',
        header: ({ column }) => <SortHeader label="Delivery" sorted={column.getIsSorted()} />,
        cell: ({ row }) => (
          <span className="inline-flex items-center gap-1.5 text-[13px] text-[#050505]">
            <span
              className={cn(
                'size-2 rounded-full',
                isActiveStatus(row.original.status) ? 'bg-[#31A24C]' : 'bg-[#8A8D91]'
              )}
            />
            {row.original.deliveryLabel}
          </span>
        ),
      }),
      helper.accessor('recommendations', {
        id: 'actions',
        header: ({ column }) => <SortHeader label="Actions" sorted={column.getIsSorted()} />,
        cell: ({ getValue }) => {
          const n = getValue();
          if (!n) return <span className="text-[#8A8D91]">—</span>;
          return (
            <span className="inline-flex rounded-full bg-[#E7F3FF] px-2 py-0.5 text-[12px] font-medium text-[#1877F2]">
              {n} recommendation{n === 1 ? '' : 's'}
            </span>
          );
        },
      }),
      helper.accessor((row) => row.results ?? undefined, {
        id: 'results',
        header: ({ column }) => <SortHeader label="Results" sorted={column.getIsSorted()} />,
        cell: ({ row }) => (
          <div className="text-right">
            <p className="text-[13px] text-[#050505] tabular-nums">
              {row.original.results ? numberFmt.format(row.original.results) : '—'}
            </p>
            {Boolean(row.original.results) && (
              <p className="text-[11px] text-[#65676B]">{row.original.resultsLabel}</p>
            )}
          </div>
        ),
      }),
      helper.accessor((row) => row.costPerResult ?? undefined, {
        id: 'costPerResult',
        header: ({ column }) => (
          <SortHeader label="Cost per result" sorted={column.getIsSorted()} />
        ),
        cell: ({ row }) => (
          <div className="text-right">
            <p className="text-[13px] text-[#050505] tabular-nums">
              {row.original.costPerResult == null
                ? '—'
                : money(row.original.costPerResult, currency)}
            </p>
            {row.original.costPerResult != null && (
              <p className="text-[11px] text-[#65676B]">Per lead</p>
            )}
          </div>
        ),
        sortUndefined: 'last',
      }),
      helper.accessor((row) => row.budgetAmount ?? undefined, {
        id: 'budget',
        header: ({ column }) => <SortHeader label="Budget" sorted={column.getIsSorted()} />,
        cell: ({ row }) => (
          <span className="text-[13px] text-[#050505]">
            {row.original.budgetLabel ?? 'Using campaign budget'}
          </span>
        ),
        sortUndefined: 'last',
      }),
      helper.accessor((row) => row.spend ?? undefined, {
        id: 'spend',
        header: ({ column }) => <SortHeader label="Amount spent" sorted={column.getIsSorted()} />,
        cell: ({ getValue }) => (
          <span className="block text-right text-[13px] text-[#050505] tabular-nums">
            {getValue() === undefined ? '—' : money(getValue() ?? 0, currency)}
          </span>
        ),
        sortUndefined: 'last',
      }),
      helper.accessor((row) => row.impressions ?? undefined, {
        id: 'impressions',
        header: ({ column }) => <SortHeader label="Impressions" sorted={column.getIsSorted()} />,
        cell: ({ getValue }) => {
          const v = getValue();
          return (
            <span className="block text-right text-[13px] text-[#050505] tabular-nums">
              {v == null ? '—' : numberFmt.format(v)}
            </span>
          );
        },
        sortUndefined: 'last',
      }),
      helper.accessor((row) => row.reach ?? undefined, {
        id: 'reach',
        header: ({ column }) => <SortHeader label="Reach" sorted={column.getIsSorted()} />,
        cell: ({ getValue }) => {
          const value = getValue();
          return (
            <span className="block text-right text-[13px] text-[#050505] tabular-nums">
              {value == null ? '—' : numberFmt.format(value)}
            </span>
          );
        },
        sortUndefined: 'last',
      }),
      helper.accessor('endsLabel', {
        id: 'ends',
        header: ({ column }) => <SortHeader label="Ends" sorted={column.getIsSorted()} />,
        cell: ({ getValue }) => <span className="text-[13px] text-[#050505]">{getValue()}</span>,
      }),
      helper.accessor((row) => row.clicks ?? undefined, {
        id: 'clicks',
        header: ({ column }) => <SortHeader label="Clicks (all)" sorted={column.getIsSorted()} />,
        cell: ({ getValue }) => {
          const value = getValue();
          return (
            <span className="block text-right text-[13px] tabular-nums">
              {value == null ? '—' : numberFmt.format(value)}
            </span>
          );
        },
        sortUndefined: 'last',
      }),
      helper.accessor((row) => row.ctr ?? undefined, {
        id: 'ctr',
        header: ({ column }) => <SortHeader label="CTR (all)" sorted={column.getIsSorted()} />,
        cell: ({ getValue }) => {
          const value = getValue();
          return (
            <span className="block text-right text-[13px] tabular-nums">
              {value == null ? '—' : `${value.toFixed(2)}%`}
            </span>
          );
        },
        sortUndefined: 'last',
      }),
      helper.accessor((row) => row.cpc ?? undefined, {
        id: 'cpc',
        header: ({ column }) => <SortHeader label="CPC (all)" sorted={column.getIsSorted()} />,
        cell: ({ getValue }) => {
          const value = getValue();
          return (
            <span className="block text-right text-[13px] tabular-nums">
              {value == null ? '—' : money(value, currency)}
            </span>
          );
        },
        sortUndefined: 'last',
      }),
      helper.accessor('scheduleLabel', {
        id: 'schedule',
        header: ({ column }) => <SortHeader label="Schedule" sorted={column.getIsSorted()} />,
        cell: ({ getValue }) => <span className="text-[13px] text-[#050505]">{getValue()}</span>,
      }),
      helper.accessor('attributionLabel', {
        id: 'attribution',
        header: 'Attribution setting',
        cell: ({ getValue }) => (
          <span className="text-[13px] text-[#050505]">{getValue() ?? '—'}</span>
        ),
        enableSorting: false,
      }),
      helper.accessor('bidStrategyLabel', {
        id: 'bidStrategy',
        header: 'Bid strategy',
        cell: ({ getValue }) => (
          <span className="text-[13px] text-[#050505]">{getValue() ?? '—'}</span>
        ),
        enableSorting: false,
      }),
      helper.accessor((row) => row.linkClicks ?? undefined, {
        id: 'linkClicks',
        header: ({ column }) => <SortHeader label="Link clicks" sorted={column.getIsSorted()} />,
        cell: ({ getValue }) => {
          const value = getValue();
          return (
            <span className="block text-right text-[13px] tabular-nums">
              {value == null ? '—' : numberFmt.format(value)}
            </span>
          );
        },
        sortUndefined: 'last',
      }),
      helper.accessor((row) => row.cpm ?? undefined, {
        id: 'cpm',
        header: ({ column }) => <SortHeader label="CPM" sorted={column.getIsSorted()} />,
        cell: ({ getValue }) => {
          const value = getValue();
          return (
            <span className="block text-right text-[13px] tabular-nums">
              {value == null ? '—' : money(value, currency)}
            </span>
          );
        },
        sortUndefined: 'last',
      }),
      helper.accessor((row) => row.frequency ?? undefined, {
        id: 'frequency',
        header: ({ column }) => <SortHeader label="Frequency" sorted={column.getIsSorted()} />,
        cell: ({ getValue }) => {
          const value = getValue();
          return (
            <span className="block text-right text-[13px] tabular-nums">
              {value == null ? '—' : value.toFixed(2)}
            </span>
          );
        },
        sortUndefined: 'last',
      }),
      helper.accessor((row) => row.landingPageViews ?? undefined, {
        id: 'landingPageViews',
        header: ({ column }) => (
          <SortHeader label="Landing page views" sorted={column.getIsSorted()} />
        ),
        cell: ({ getValue }) => {
          const value = getValue();
          return (
            <span className="block text-right text-[13px] tabular-nums">
              {value == null ? '—' : numberFmt.format(value)}
            </span>
          );
        },
        sortUndefined: 'last',
      }),
      ...ADS_EXTRA_COLUMNS.map((item) =>
        helper.accessor((row) => row.extra?.[item.id] ?? undefined, {
          id: item.id,
          header: ({ column }) => <SortHeader label={item.label} sorted={column.getIsSorted()} />,
          cell: ({ row }) => (
            <span className="block text-right text-[13px] tabular-nums">
              {extraColumnText(item, row.original.extra, currency)}
            </span>
          ),
          sortUndefined: 'last' as const,
        })
      ),
    ]);
    // openDetail is stable enough via closure; recreate when level/currency change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [level, currency, statusBusy, canChangeStatus]);

  function openDetail(row: ManagerRow) {
    if (row.campaign) onSelectDetail({ kind: 'campaign', campaign: row.campaign });
    else if (row.adset) onSelectDetail({ kind: 'adset', adset: row.adset });
    else if (row.ad) onSelectDetail({ kind: 'ad', ad: row.ad });
  }

  function applySelection(next: RowSelectionState) {
    setRowSelection(next);
    const ids = Object.keys(next).filter((id) => next[id]);
    if (level === 'campaigns') {
      setSelectedCampaignIds(ids);
      setSelectedAdSetIds([]);
      setSelectedAdIds([]);
    } else if (level === 'adsets') {
      setSelectedAdSetIds(ids);
      setSelectedAdIds([]);
    } else {
      setSelectedAdIds(ids);
    }
  }

  const table = useTable(
    {
      features,
      data: rows.length ? rows : EMPTY_ROWS,
      columns,
      getRowId: (row) => row.id,
      state: {
        rowSelection,
        sorting,
        columnVisibility: visibility,
        pagination:
          level === 'ads' ? pagination : { pageIndex: 0, pageSize: Math.max(rows.length, 1) },
      },
      onRowSelectionChange: (updater) => {
        const next = typeof updater === 'function' ? updater(rowSelection) : updater;
        applySelection(next);
      },
      onSortingChange: setSorting,
      onColumnVisibilityChange: setVisibility,
      onPaginationChange: setPagination,
      enableRowSelection: true,
      manualPagination: false,
    },
    (state) => ({
      rowSelection: state.rowSelection,
      sorting: state.sorting,
      columnVisibility: state.columnVisibility,
      pagination: state.pagination,
    })
  );

  const visibleRows = table.getRowModel().rows;
  const pageCount = table.getPageCount();
  const selectedCount =
    level === 'campaigns'
      ? selectedCampaignIds.length
      : level === 'adsets'
        ? selectedAdSetIds.length
        : selectedAdIds.length;
  const hasSelection = selectedCount > 0;

  /** The one selected row, for the changes that work on one thing at a time. */
  const single = selectedCount === 1 ? rows.find((row) => row.id === selectedIds()[0]) : undefined;

  function selectedOrFirstRow(): ManagerRow | null {
    const id =
      level === 'campaigns'
        ? selectedCampaignIds[0]
        : level === 'adsets'
          ? selectedAdSetIds[0]
          : selectedAdIds[0];
    if (id) {
      const found = rows.find((r) => r.id === id);
      if (found) return found;
    }
    return rows[0] ?? null;
  }

  function openSelectedInMeta() {
    const act = actNumber(accountId);
    const ids = selectedIds();
    const tool = level === 'campaigns' ? 'campaigns' : level === 'adsets' ? 'adsets' : 'ads';
    const param =
      level === 'campaigns'
        ? 'selected_campaign_ids'
        : level === 'adsets'
          ? 'selected_adset_ids'
          : 'selected_ad_ids';
    const qs = ids.length ? `&${param}=${ids.join(',')}` : '';
    window.open(
      `https://adsmanager.facebook.com/adsmanager/manage/${tool}?act=${act}${qs}`,
      '_blank',
      'noopener,noreferrer'
    );
  }

  /** The table as it is on screen: same columns, same order, every page. */
  function exportGridCsv() {
    const shown = METRIC_COLUMNS.filter((col) => visibility[col.id] !== false);
    downloadAdsCsv(
      `ads-${level}-${accountId}.csv`,
      ['Name', 'Status', ...shown.map((col) => col.label)],
      table
        .getSortedRowModel()
        .rows.map(({ original: row }) => [
          row.name,
          row.status,
          ...shown.map((col) => CSV_VALUE[col.id](row)),
        ])
    );
  }

  function showDetails() {
    const row = selectedOrFirstRow();
    if (row) {
      openDetail(row);
      return;
    }
    openSelectedInMeta();
  }

  const totals = useMemo(() => {
    const results = rows.reduce((sum, r) => sum + (r.results ?? 0), 0);
    const spend = rows.reduce((sum, r) => sum + (r.spend ?? 0), 0);
    return {
      count: rows.length,
      results,
      spend,
      impressions: rows.reduce((sum, r) => sum + (r.impressions ?? 0), 0),
      costPerResult: results > 0 ? spend / results : null,
    };
  }, [rows]);

  const entityLabel = level === 'campaigns' ? 'campaigns' : level === 'adsets' ? 'ad sets' : 'ads';

  const adsTabLabel =
    selectedAdSetIds.length > 0
      ? `Ads for ${selectedAdSetIds.length} Ad set${selectedAdSetIds.length === 1 ? '' : 's'}`
      : selectedCampaignIds.length > 0
        ? `Ads for ${selectedCampaignIds.length} Campaign${selectedCampaignIds.length === 1 ? '' : 's'}`
        : 'Ads';

  const stickyCell =
    'sticky z-20 bg-white group-hover:bg-[#F0F2F5] group-data-[selected=true]:bg-[#E7F3FF]';

  const levelTitle = level === 'campaigns' ? 'Campaigns' : level === 'adsets' ? 'Ad sets' : 'Ads';

  return (
    <div className="meta-ads-manager flex min-h-[calc(100vh-3rem)] gap-0 bg-[#E4E6EB] text-[#050505]">
      {/* Meta secondary nav only — cleaner than triple sidebars */}
      <aside className="hidden w-[210px] shrink-0 flex-col border-r border-[#DADDE1] bg-white lg:flex">
        <div className="flex items-center gap-2 border-b border-[#DADDE1] px-4 py-3.5">
          <div className="flex size-7 items-center justify-center rounded-lg bg-[#1877F2] text-[11px] font-bold text-white">
            Ads
          </div>
          <span className="text-[15px] font-bold tracking-tight text-[#050505]">Ads Manager</span>
        </div>
        <nav className="flex-1 space-y-0.5 p-2.5">
          {META_NAV.map((item) => {
            const Icon =
              item.key === 'overview'
                ? Gauge
                : item.key === 'campaigns'
                  ? LayoutGrid
                  : item.key === 'reporting'
                    ? BarChart3
                    : item.key === 'audiences'
                      ? Users
                      : item.key === 'catalogs'
                        ? Package
                        : item.key === 'leadforms'
                          ? FileText
                          : item.key === 'changes'
                            ? History
                            : item.key === 'settings'
                              ? SlidersHorizontal
                              : item.key === 'billing'
                                ? CreditCard
                                : item.key === 'events'
                                  ? Star
                                  : Columns3;
            const active =
              (item.key === 'campaigns' && shellView === 'campaigns') ||
              (item.key === 'overview' && shellView === 'overview') ||
              (item.key === 'audiences' && shellView === 'audiences') ||
              (item.key === 'catalogs' && shellView === 'catalogs') ||
              (item.key === 'reporting' && shellView === 'reporting') ||
              ((item.key === 'leadforms' || item.key === 'changes') && shellView === item.key);
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => handleNav(item.key)}
                title={item.inApp ? undefined : 'Opens in Meta'}
                className={cn(
                  'flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-left text-[13px] font-medium transition',
                  active ? 'bg-[#E7F3FF] text-[#1877F2]' : 'text-[#050505] hover:bg-[#F0F2F5]'
                )}
              >
                <Icon
                  className={cn('size-4 shrink-0', active ? 'text-[#1877F2]' : 'text-[#65676B]')}
                />
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
                {!item.inApp && <span className="text-[10px] font-normal text-[#8A8D91]">↗</span>}
              </button>
            );
          })}
        </nav>
      </aside>

      {/* Main workspace */}
      <div className="m-0 flex min-w-0 flex-1 flex-col overflow-hidden bg-white lg:m-3 lg:rounded-xl lg:border lg:border-[#DADDE1] lg:shadow-sm">
        {/* Top bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#DADDE1] px-4 py-3">
          <div className="flex min-w-0 flex-wrap items-center gap-2.5">
            <h1 className="text-[20px] font-bold tracking-tight text-[#050505]">{levelTitle}</h1>
            <label className="relative inline-flex max-w-[260px] items-center">
              <select
                value={accountId}
                onChange={(e) => onAccountChange(e.target.value)}
                className="h-9 max-w-[260px] cursor-pointer appearance-none truncate rounded-lg border border-[#DADDE1] bg-[#F5F6F7] py-1 pr-8 pl-3 text-[13px] font-medium text-[#050505] outline-none hover:bg-[#EBEDF0] focus:border-[#1877F2]"
                aria-label="Ad account"
              >
                {accounts.map((account) => (
                  <option key={account.id} value={account.id}>
                    {account.name}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute top-1/2 right-2.5 size-3.5 -translate-y-1/2 text-[#65676B]" />
            </label>
          </div>
          {/* The other views have their own line: they are read at other times. */}
          {(shellView === 'campaigns' || shellView === 'overview') && (
            <SavedNote
              readAt={data.readAt}
              refreshing={data.refreshing}
              notice={data.notice}
              error={refreshError}
              onRefresh={onRefresh}
              isRefreshing={isRefreshing}
              className="max-w-xl"
            />
          )}
        </div>

        {/* Filter pills */}
        <div className="flex flex-wrap items-center gap-2 border-b border-[#DADDE1] bg-[#FAFBFC] px-4 py-3">
          <FilterPill
            active={statusFilter === 'all' && !hadDeliveryOnly && extraFilter === 'none'}
            onClick={() => clearExtraFilters()}
          >
            All ads
          </FilterPill>
          <div className="relative">
            <FilterPill
              active={extraFilter === 'actions'}
              onClick={() => {
                setActionsOpen((v) => !v);
                setSeeMoreOpen(false);
              }}
            >
              Actions
              <ChevronDown className="size-3" />
            </FilterPill>
            {actionsOpen && (
              <>
                <button
                  type="button"
                  className="fixed inset-0 z-40 cursor-default"
                  aria-label="Close actions menu"
                  onClick={() => setActionsOpen(false)}
                />
                <div className="absolute top-full left-0 z-50 mt-1 w-56 rounded-lg border border-[#DADDE1] bg-white py-1 shadow-xl">
                  <button
                    type="button"
                    className="block w-full px-3 py-2 text-left text-[13px] hover:bg-[#F5F6F7]"
                    onClick={() => {
                      setExtraFilter('actions');
                      setHadDeliveryOnly(false);
                      setStatusFilter('all');
                      setActionsOpen(false);
                    }}
                  >
                    Has recommendations
                  </button>
                  <button
                    type="button"
                    className="block w-full px-3 py-2 text-left text-[13px] hover:bg-[#F5F6F7]"
                    onClick={() => {
                      setExtraFilter('with_issues');
                      setHadDeliveryOnly(false);
                      setStatusFilter('all');
                      setActionsOpen(false);
                    }}
                  >
                    With issues
                  </button>
                  <button
                    type="button"
                    className="block w-full px-3 py-2 text-left text-[13px] text-[#1877F2] hover:bg-[#F5F6F7]"
                    onClick={() => {
                      setExtraFilter('none');
                      setActionsOpen(false);
                      openMetaTool('campaigns', accountId);
                    }}
                  >
                    Open actions in Meta ↗
                  </button>
                </div>
              </>
            )}
          </div>
          <FilterPill
            active={statusFilter === 'active' && extraFilter === 'none'}
            onClick={() => {
              setStatusFilter('active');
              setHadDeliveryOnly(false);
              setExtraFilter('none');
            }}
          >
            Active ads
          </FilterPill>
          <FilterPill
            active={hadDeliveryOnly && extraFilter === 'none'}
            onClick={() => {
              setHadDeliveryOnly((v) => !v);
              setExtraFilter('none');
            }}
          >
            Had delivery
          </FilterPill>
          <FilterPill
            active={statusFilter === 'paused' && extraFilter === 'none'}
            onClick={() => {
              setStatusFilter('paused');
              setHadDeliveryOnly(false);
              setExtraFilter('none');
            }}
          >
            Paused
          </FilterPill>
          <div className="relative">
            <FilterPill
              active={extraFilter === 'learning' || extraFilter === 'zero_results'}
              onClick={() => {
                setSeeMoreOpen((v) => !v);
                setActionsOpen(false);
              }}
            >
              + See more
              <ChevronDown className="size-3" />
            </FilterPill>
            {seeMoreOpen && (
              <>
                <button
                  type="button"
                  className="fixed inset-0 z-40 cursor-default"
                  aria-label="Close see more menu"
                  onClick={() => setSeeMoreOpen(false)}
                />
                <div className="absolute top-full left-0 z-50 mt-1 w-56 rounded-lg border border-[#DADDE1] bg-white py-1 shadow-xl">
                  <button
                    type="button"
                    className="block w-full px-3 py-2 text-left text-[13px] hover:bg-[#F5F6F7]"
                    onClick={() => {
                      setExtraFilter('learning');
                      setHadDeliveryOnly(false);
                      setStatusFilter('all');
                      setSeeMoreOpen(false);
                      goCampaigns();
                    }}
                  >
                    Learning
                  </button>
                  <button
                    type="button"
                    className="block w-full px-3 py-2 text-left text-[13px] hover:bg-[#F5F6F7]"
                    onClick={() => {
                      setExtraFilter('zero_results');
                      setHadDeliveryOnly(false);
                      setStatusFilter('all');
                      setSeeMoreOpen(false);
                      goCampaigns();
                    }}
                  >
                    No results
                  </button>
                  <button
                    type="button"
                    className="block w-full px-3 py-2 text-left text-[13px] hover:bg-[#F5F6F7]"
                    onClick={() => {
                      clearExtraFilters();
                      setSeeMoreOpen(false);
                    }}
                  >
                    Clear extra filters
                  </button>
                </div>
              </>
            )}
          </div>
          <div className="relative ml-auto">
            <ToolbarBtn
              title="Create a saved view"
              onClick={() => {
                setCreateViewOpen((v) => !v);
                setSortOpen(false);
              }}
            >
              Create a view
              <ChevronDown className="size-3" />
            </ToolbarBtn>
            {createViewOpen && (
              <>
                <button
                  type="button"
                  className="fixed inset-0 z-40 cursor-default"
                  aria-label="Close create view"
                  onClick={() => setCreateViewOpen(false)}
                />
                <div className="absolute top-full right-0 z-50 mt-1 w-64 rounded-lg border border-[#DADDE1] bg-white py-1 shadow-xl">
                  <button
                    type="button"
                    className="block w-full px-3 py-2 text-left text-[13px] hover:bg-[#F5F6F7]"
                    onClick={() => {
                      setColumnsOpen(true);
                      setCreateViewOpen(false);
                      setViewNotice('Pick the columns, then use “Save current filters & columns”.');
                    }}
                  >
                    Customise columns for this view
                  </button>
                  <button
                    type="button"
                    className="block w-full px-3 py-2 text-left text-[13px] hover:bg-[#F5F6F7]"
                    onClick={() => {
                      try {
                        localStorage.setItem(
                          `ads-view:${accountId}`,
                          JSON.stringify({
                            statusFilter,
                            hadDeliveryOnly,
                            extraFilter,
                            sorting,
                            visibility,
                            savedAt: Date.now(),
                          })
                        );
                        setViewNotice('View saved for this ad account, in this browser only.');
                      } catch {
                        setViewNotice('Could not save view in this browser.');
                      }
                      setCreateViewOpen(false);
                    }}
                  >
                    Save current filters & columns
                  </button>
                  <button
                    type="button"
                    className="block w-full px-3 py-2 text-left text-[13px] hover:bg-[#F5F6F7]"
                    onClick={() => {
                      try {
                        const raw = localStorage.getItem(`ads-view:${accountId}`);
                        if (!raw) {
                          setViewNotice('No saved view yet — save one first.');
                          setCreateViewOpen(false);
                          return;
                        }
                        const saved = JSON.parse(raw) as {
                          statusFilter?: AdsStatusFilter;
                          hadDeliveryOnly?: boolean;
                          extraFilter?: ExtraFilter;
                          sorting?: typeof sorting;
                          visibility?: ColumnVisibilityState;
                        };
                        if (saved.statusFilter) setStatusFilter(saved.statusFilter);
                        if (typeof saved.hadDeliveryOnly === 'boolean') {
                          setHadDeliveryOnly(saved.hadDeliveryOnly);
                        }
                        if (saved.extraFilter) setExtraFilter(saved.extraFilter);
                        if (saved.sorting) setSorting(saved.sorting);
                        if (saved.visibility) {
                          // Columns that are newer than the saved view stay off.
                          setVisibility({ ...DEFAULT_VISIBILITY, ...saved.visibility });
                        }
                        setViewNotice('Saved view applied.');
                      } catch {
                        setViewNotice('Could not load saved view.');
                      }
                      setCreateViewOpen(false);
                      goCampaigns();
                    }}
                  >
                    Apply saved view
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
        {viewNotice && (
          <div className="flex items-center justify-between gap-2 border-b border-[#BED3F5] bg-[#E7F3FF] px-3 py-1.5 text-[12px] text-[#1877F2]">
            <span>{viewNotice}</span>
            <button type="button" className="font-semibold" onClick={() => setViewNotice(null)}>
              Dismiss
            </button>
          </div>
        )}
        <AdCreativeDrafts accountId={accountId} />

        {/* Search */}
        {shellView === 'audiences' ? (
          <AudiencesPanel
            accountId={accountId}
            accountName={data.account.name}
            onBack={goCampaigns}
          />
        ) : shellView === 'catalogs' ? (
          <CatalogsPanel
            accountId={accountId}
            accountName={data.account.name}
            onBack={goCampaigns}
          />
        ) : shellView === 'reporting' ? (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex justify-end border-b border-[#DADDE1] px-4 py-2">
              <DateRangeMenu
                shown={data}
                datePreset={datePreset}
                since={since}
                until={until}
                onSelectPreset={onSelectPreset}
                onSince={onSince}
                onUntil={onUntil}
              />
            </div>
            <AdsReportingPanel
              accountId={accountId}
              currency={currency}
              date={
                since && until && since <= until
                  ? { mode: 'range', since, until }
                  : { mode: 'preset', datePreset }
              }
              onBack={goCampaigns}
            />
          </div>
        ) : shellView === 'leadforms' ? (
          <AdsLeadForms accountId={accountId} onBack={goCampaigns} />
        ) : shellView === 'changes' ? (
          <AdsChangeLog accountId={accountId} currency={currency} onBack={goCampaigns} />
        ) : shellView === 'overview' ? (
          <div className="flex-1 overflow-auto bg-[#F0F2F5] p-4">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-[17px] font-bold text-[#050505]">Account overview</h2>
                <p className="text-[13px] text-[#65676B]">
                  Numbers from Meta for {data.account.name} ({actNumber(accountId)}),{' '}
                  {dayRangeLabel(data.since, data.until)}
                </p>
              </div>
              <div className="flex gap-2">
                <ToolbarBtn onClick={goCampaigns}>View campaigns</ToolbarBtn>
                <ToolbarBtn primary onClick={() => openMetaTool('overview', accountId)}>
                  Open in Meta ↗
                </ToolbarBtn>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {(
                [
                  { label: 'Amount spent', value: money(data.totals.spend, currency) },
                  { label: 'Impressions', value: numberFmt.format(data.totals.impressions) },
                  {
                    label: 'Reach',
                    value: data.totals.reach === null ? '—' : numberFmt.format(data.totals.reach),
                  },
                  { label: 'Clicks', value: numberFmt.format(data.totals.clicks) },
                  { label: 'CTR', value: `${data.totals.ctr.toFixed(2)}%` },
                  { label: 'CPC', value: money(data.totals.cpc, currency) },
                  { label: 'Leads', value: numberFmt.format(data.totals.leads) },
                  {
                    label: 'Cost per lead',
                    value:
                      data.totals.costPerLead == null
                        ? '—'
                        : money(data.totals.costPerLead, currency),
                  },
                ] as const
              ).map((stat) => (
                <div
                  key={stat.label}
                  className="rounded-lg border border-[#DADDE1] bg-white p-4 shadow-sm"
                >
                  <p className="text-[11px] font-semibold tracking-wide text-[#65676B] uppercase">
                    {stat.label}
                  </p>
                  <p className="mt-2 text-2xl font-semibold text-[#050505] tabular-nums">
                    {data.notSaved && stat.label !== 'Reach' ? '—' : stat.value}
                  </p>
                </div>
              ))}
            </div>
            <div className="mt-4 rounded-lg border border-[#DADDE1] bg-white p-4 text-[13px] text-[#65676B]">
              <p>
                <span className="font-semibold text-[#050505]">Campaigns:</span>{' '}
                {numberFmt.format(data.campaigns.length)} ·{' '}
                <span className="font-semibold text-[#050505]">Ad sets:</span>{' '}
                {numberFmt.format(data.adSets.length)} ·{' '}
                <span className="font-semibold text-[#050505]">Ads:</span>{' '}
                {numberFmt.format(data.ads.length)} ·{' '}
                <span className="font-semibold text-[#050505]">Currency:</span>{' '}
                {data.account.currency}
              </p>
              <p className="mt-2">
                Connected with a per-account Meta token. Pausing, daily budgets, names and paused
                copies work here. Billing and Events still open in Meta.
              </p>
            </div>
          </div>
        ) : (
          <>
            <div className="border-b border-[#DADDE1] px-4 py-3">
              <label className="relative block">
                <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-[#8A8D91]" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search by name"
                  className="h-10 w-full rounded-lg border border-[#DADDE1] bg-[#F5F6F7] pr-3 pl-10 text-[13px] text-[#050505] outline-none placeholder:text-[#8A8D91] focus:border-[#1877F2] focus:bg-white"
                />
              </label>
            </div>

            {/* Tabs + date */}
            <div className="flex flex-wrap items-end justify-between gap-2 border-b border-[#DADDE1] px-3 pt-1">
              <div className="flex min-w-0 flex-wrap items-end gap-0" role="tablist">
                {(
                  [
                    {
                      id: 'campaigns' as const,
                      label: 'Campaigns',
                      icon: Folder,
                      count: selectedCampaignIds.length,
                      clear: () => {
                        setSelectedCampaignIds([]);
                        setSelectedAdSetIds([]);
                        setSelectedAdIds([]);
                      },
                    },
                    {
                      id: 'adsets' as const,
                      label: 'Ad sets',
                      icon: LayoutGrid,
                      count: selectedAdSetIds.length,
                      clear: () => {
                        setSelectedAdSetIds([]);
                        setSelectedAdIds([]);
                      },
                    },
                    {
                      id: 'ads' as const,
                      label: adsTabLabel,
                      icon: Copy,
                      count: selectedAdIds.length,
                      clear: () => setSelectedAdIds([]),
                    },
                  ] as const
                ).map((tab) => {
                  const Icon = tab.icon;
                  const active = level === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setLevel(tab.id)}
                      className={cn(
                        'inline-flex items-center gap-1.5 rounded-t-lg border-b-2 px-3.5 py-3 text-[13px] font-semibold transition',
                        active
                          ? 'border-[#1877F2] bg-[#E7F3FF]/60 text-[#1877F2]'
                          : 'border-transparent text-[#65676B] hover:bg-[#F5F6F7] hover:text-[#050505]'
                      )}
                    >
                      <Icon className="size-3.5 shrink-0" />
                      <span className="truncate">{tab.label}</span>
                      <SelectionPill count={tab.count} onClear={tab.clear} />
                    </button>
                  );
                })}
              </div>
              <div className="pr-1 pb-2">
                <DateRangeMenu
                  shown={data}
                  datePreset={datePreset}
                  since={since}
                  until={until}
                  onSelectPreset={onSelectPreset}
                  onSince={onSince}
                  onUntil={onUntil}
                />
              </div>
            </div>

            {/* Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#DADDE1] bg-white px-4 py-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <ToolbarBtn
                  success
                  title="Create campaign in Meta Ads Manager"
                  onClick={() => openMetaTool('create', accountId)}
                >
                  <Plus className="size-3.5" />
                  Create in Meta ↗
                </ToolbarBtn>
                <ToolbarBtn
                  title="Edit, duplicate, delete or A/B test in Meta Ads Manager"
                  onClick={openSelectedInMeta}
                >
                  {hasSelection ? `Open ${selectedCount} in Meta ↗` : 'Open in Meta ↗'}
                </ToolbarBtn>
                <ToolbarBtn title="Details of the selected (or first) row" onClick={showDetails}>
                  Details
                </ToolbarBtn>
                {canChangeStatus && (
                  <>
                    <ToolbarBtn
                      title="Pause selected in Podo"
                      disabled={!hasSelection || statusBusy}
                      onClick={() => askStatus(selectedIds(), 'PAUSED')}
                    >
                      Pause
                    </ToolbarBtn>
                    <ToolbarBtn
                      title="Turn on selected in Podo"
                      disabled={!hasSelection || statusBusy}
                      onClick={() => askStatus(selectedIds(), 'ACTIVE')}
                    >
                      Turn on
                    </ToolbarBtn>
                  </>
                )}
                <ToolbarBtn
                  title={
                    selectedAdSetIds[0]
                      ? 'Generate AI creatives for the selected ad set (draft only — never publishes)'
                      : 'Generate AI creatives from brand kit (draft only — never publishes)'
                  }
                  disabled={creativeBusy}
                  onClick={() => void runCreativeHelper()}
                >
                  <Sparkles className="size-3.5" />
                  {creativeBusy ? 'Generating…' : 'AI creatives'}
                </ToolbarBtn>
                <div className="relative">
                  <ToolbarBtn title="More actions" onClick={() => setMoreOpen((v) => !v)}>
                    More
                    <ChevronDown className="size-3" />
                  </ToolbarBtn>
                  {moreOpen && (
                    <>
                      <button
                        type="button"
                        className="fixed inset-0 z-40 cursor-default"
                        aria-label="Close more menu"
                        onClick={() => setMoreOpen(false)}
                      />
                      <div className="absolute top-full left-0 z-50 mt-1 w-56 rounded-lg border border-[#DADDE1] bg-white py-1 shadow-xl">
                        <button
                          type="button"
                          className="block w-full px-3 py-2 text-left text-[13px] hover:bg-[#F5F6F7]"
                          onClick={() => {
                            setMoreOpen(false);
                            onRefresh?.();
                          }}
                        >
                          Refresh campaign data
                        </button>
                        {canChangeStatus && (
                          <>
                            <ChangeMenuItem
                              label="Change daily budget"
                              hint={
                                !single
                                  ? 'Select one row first'
                                  : level === 'ads'
                                    ? 'Set on the campaign or ad set'
                                    : single.budgetType !== 'daily'
                                      ? 'This row has no daily budget'
                                      : null
                              }
                              busy={statusBusy}
                              onClick={() => {
                                const kind = entityKind();
                                if (!single?.budgetAmount || kind === 'ad') return;
                                setMoreOpen(false);
                                setChange({
                                  type: 'budget',
                                  kind,
                                  id: single.id,
                                  name: single.name,
                                  current: single.budgetAmount,
                                });
                              }}
                            />
                            {(['rename', 'duplicate'] as const).map((type) => (
                              <ChangeMenuItem
                                key={type}
                                label={type === 'rename' ? 'Rename' : 'Make a paused copy'}
                                hint={single ? null : 'Select one row first'}
                                busy={statusBusy}
                                onClick={() => {
                                  if (!single) return;
                                  setMoreOpen(false);
                                  setChange({
                                    type,
                                    kind: entityKind(),
                                    id: single.id,
                                    name: single.name,
                                  });
                                }}
                              />
                            ))}
                            <ChangeMenuItem
                              label="New lead campaign"
                              hint={null}
                              busy={statusBusy}
                              onClick={() => {
                                setMoreOpen(false);
                                setCreateOpen(true);
                              }}
                            />
                          </>
                        )}
                        <button
                          type="button"
                          className="block w-full px-3 py-2 text-left text-[13px] hover:bg-[#F5F6F7]"
                          onClick={() => {
                            setMoreOpen(false);
                            setColumnsOpen(true);
                          }}
                        >
                          Customise columns
                        </button>
                        <button
                          type="button"
                          className="block w-full px-3 py-2 text-left text-[13px] hover:bg-[#F5F6F7]"
                          onClick={() => {
                            setMoreOpen(false);
                            exportGridCsv();
                          }}
                        >
                          Export table CSV
                        </button>
                        <button
                          type="button"
                          className="block w-full px-3 py-2 text-left text-[13px] hover:bg-[#F5F6F7]"
                          onClick={() => {
                            setMoreOpen(false);
                            goReporting();
                          }}
                        >
                          Ads reporting
                        </button>
                        {(['leadforms', 'changes'] as const).map((view) => (
                          <button
                            key={view}
                            type="button"
                            className="block w-full px-3 py-2 text-left text-[13px] hover:bg-[#F5F6F7]"
                            onClick={() => {
                              setMoreOpen(false);
                              setShellView(view);
                            }}
                          >
                            {view === 'leadforms' ? 'Lead forms' : 'Changes made from Podo Social'}
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <ToolbarBtn onClick={() => setColumnsOpen(true)}>
                  Columns
                  <ChevronDown className="size-3" />
                </ToolbarBtn>
                <div className="relative">
                  <ToolbarBtn
                    title="Sort rows"
                    onClick={() => {
                      setSortOpen((v) => !v);
                      setMoreOpen(false);
                    }}
                  >
                    Sort
                    <ChevronDown className="size-3" />
                  </ToolbarBtn>
                  {sortOpen && (
                    <>
                      <button
                        type="button"
                        className="fixed inset-0 z-40 cursor-default"
                        aria-label="Close sort menu"
                        onClick={() => setSortOpen(false)}
                      />
                      <div className="absolute top-full right-0 z-50 mt-1 w-52 rounded-lg border border-[#DADDE1] bg-white py-1 shadow-xl">
                        {SORT_OPTIONS.map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            className={cn(
                              'block w-full px-3 py-2 text-left text-[13px] hover:bg-[#F5F6F7]',
                              sorting[0]?.id === opt.id &&
                                'bg-[#E7F3FF] font-semibold text-[#1877F2]'
                            )}
                            onClick={() => {
                              setSorting([{ id: opt.id, desc: opt.desc }]);
                              setSortOpen(false);
                            }}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              </div>
            </div>

            {/* Ads pager */}
            {level === 'ads' && filteredAds.length > ADS_PAGE_SIZE && (
              <div className="flex items-center justify-between gap-2 border-b border-[#DADDE1] bg-[#F7F8FA] px-3 py-1.5">
                <p className="text-[12px] text-[#65676B]">
                  Showing {pagination.pageIndex * ADS_PAGE_SIZE + 1}–
                  {Math.min((pagination.pageIndex + 1) * ADS_PAGE_SIZE, filteredAds.length)} of{' '}
                  {filteredAds.length} ads
                </p>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={!table.getCanPreviousPage()}
                    onClick={() => table.previousPage()}
                    className="inline-flex size-8 items-center justify-center rounded-md border border-[#DADDE1] bg-white disabled:opacity-40"
                    aria-label="Previous ads"
                  >
                    <ChevronLeft className="size-4" />
                  </button>
                  <button
                    type="button"
                    disabled={!table.getCanNextPage()}
                    onClick={() => table.nextPage()}
                    className="inline-flex size-8 items-center justify-center rounded-md border border-[#DADDE1] bg-white disabled:opacity-40"
                    aria-label="Next ads"
                  >
                    <ChevronRight className="size-4" />
                  </button>
                </div>
              </div>
            )}

            {/* Table */}
            <div className="relative min-h-0 flex-1 overflow-auto">
              <table className="w-max min-w-full border-collapse text-left text-[13px]">
                <thead className="sticky top-0 z-30">
                  {table.getHeaderGroups().map((group) => (
                    <tr key={group.id} className="border-b border-[#DADDE1] bg-[#F5F6F7]">
                      {group.headers.map((header) => {
                        const sticky =
                          header.column.id === 'select' ||
                          header.column.id === 'toggle' ||
                          header.column.id === 'name';
                        const left =
                          header.column.id === 'select'
                            ? 0
                            : header.column.id === 'toggle'
                              ? 40
                              : header.column.id === 'name'
                                ? 96
                                : undefined;
                        return (
                          <th
                            key={header.id}
                            className={cn(
                              'px-3 py-2 text-[11px] font-semibold tracking-wide whitespace-nowrap text-[#65676B] uppercase',
                              sticky && 'sticky z-40 bg-[#F5F6F7]',
                              header.column.id === 'name' &&
                                'shadow-[2px_0_4px_-2px_rgba(0,0,0,0.12)]'
                            )}
                            style={{
                              left,
                              minWidth:
                                header.column.id === 'name'
                                  ? 220
                                  : header.column.id === 'select'
                                    ? 40
                                    : header.column.id === 'toggle'
                                      ? 56
                                      : 120,
                            }}
                          >
                            {header.isPlaceholder ? null : header.column.getCanSort() ? (
                              <button
                                type="button"
                                className="inline-flex items-center gap-1 hover:text-[#050505]"
                                onClick={header.column.getToggleSortingHandler()}
                              >
                                <table.FlexRender header={header} />
                              </button>
                            ) : (
                              <table.FlexRender header={header} />
                            )}
                          </th>
                        );
                      })}
                    </tr>
                  ))}
                </thead>
                <tbody>
                  {visibleRows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={table.getVisibleLeafColumns().length}
                        className="px-4 py-12 text-center text-sm text-[#65676B]"
                      >
                        No {entityLabel} match the current filters.
                      </td>
                    </tr>
                  ) : (
                    visibleRows.map((row) => (
                      <tr
                        key={row.id}
                        data-selected={row.getIsSelected() || undefined}
                        className={cn(
                          'group cursor-pointer border-b border-[#E4E6EB] transition-colors hover:bg-[#F0F2F5]',
                          row.getIsSelected() && 'bg-[#E7F3FF]'
                        )}
                        onClick={() => openDetail(row.original)}
                      >
                        {row.getVisibleCells().map((cell) => {
                          const sticky =
                            cell.column.id === 'select' ||
                            cell.column.id === 'toggle' ||
                            cell.column.id === 'name';
                          const left =
                            cell.column.id === 'select'
                              ? 0
                              : cell.column.id === 'toggle'
                                ? 40
                                : cell.column.id === 'name'
                                  ? 96
                                  : undefined;
                          return (
                            <td
                              key={cell.id}
                              className={cn(
                                'px-3 py-3 align-middle',
                                sticky && stickyCell,
                                cell.column.id === 'name' &&
                                  'shadow-[2px_0_4px_-2px_rgba(0,0,0,0.08)]'
                              )}
                              style={{
                                left,
                                minWidth: cell.column.id === 'name' ? 220 : undefined,
                              }}
                              onClick={
                                cell.column.id === 'select' || cell.column.id === 'toggle'
                                  ? (e) => e.stopPropagation()
                                  : undefined
                              }
                            >
                              <table.FlexRender cell={cell} />
                            </td>
                          );
                        })}
                      </tr>
                    ))
                  )}
                </tbody>
                <tfoot className="sticky bottom-0 z-30">
                  <tr className="border-t border-[#DADDE1] bg-[#F0F2F5] font-medium">
                    <td className={cn(stickyCell, 'sticky left-0 z-40 bg-[#F0F2F5] px-3 py-2.5')} />
                    <td
                      className={cn(stickyCell, 'sticky z-40 bg-[#F0F2F5] px-3 py-2.5')}
                      style={{ left: 40 }}
                    />
                    <td
                      className={cn(
                        stickyCell,
                        'sticky z-40 bg-[#F0F2F5] px-3 py-2.5 text-[12px] text-[#050505] shadow-[2px_0_4px_-2px_rgba(0,0,0,0.08)]'
                      )}
                      style={{ left: 96 }}
                    >
                      Results from {numberFmt.format(totals.count)} {entityLabel}
                    </td>
                    {table
                      .getVisibleLeafColumns()
                      .filter((c) => !['select', 'toggle', 'name'].includes(c.id))
                      .map((col) => {
                        let content: ReactNode = '';
                        if (data.notSaved && ['results', 'spend', 'impressions'].includes(col.id))
                          content = <span className="block text-right text-[#8A8D91]">—</span>;
                        else if (col.id === 'results')
                          content = (
                            <span className="block text-right tabular-nums">
                              {numberFmt.format(totals.results)}
                            </span>
                          );
                        else if (col.id === 'costPerResult')
                          content = (
                            <span className="block text-right tabular-nums">
                              {totals.costPerResult == null
                                ? '—'
                                : money(totals.costPerResult, currency)}
                            </span>
                          );
                        else if (col.id === 'spend')
                          content = (
                            <span className="block text-right text-[12px] tabular-nums">
                              {money(totals.spend, currency)}{' '}
                              <span className="font-normal text-[#65676B]">Total Spent</span>
                            </span>
                          );
                        else if (col.id === 'impressions')
                          content = (
                            <span className="block text-right tabular-nums">
                              {numberFmt.format(totals.impressions)}{' '}
                              <span className="font-normal text-[#65676B]">Total</span>
                            </span>
                          );
                        else if (col.id === 'reach')
                          content = <span className="block text-right text-[#8A8D91]">—</span>;
                        return (
                          <td key={col.id} className="bg-[#F0F2F5] px-3 py-2.5 text-[12px]">
                            {content}
                          </td>
                        );
                      })}
                  </tr>
                </tfoot>
              </table>
            </div>

            <div className="flex items-center justify-between border-t border-[#DADDE1] px-3 py-2 text-[12px] text-[#65676B]">
              <span>
                {numberFmt.format(totals.count)} {entityLabel}
                {level === 'ads' && pageCount > 1
                  ? ` · page ${pagination.pageIndex + 1} of ${pageCount}`
                  : ''}
              </span>
              <span className="text-[11px]">
                Horizontal scroll for more columns · first 3 stay fixed
              </span>
            </div>
          </>
        )}

        {change && (
          <AdsChangeDialog
            change={change}
            accountId={accountId}
            currency={currency}
            onRun={runChange}
            onClose={() => setChange(null)}
          />
        )}
        {createOpen && (
          <AdsCreateLeadCampaign
            accountId={accountId}
            currency={currency}
            onRun={runChange}
            onClose={() => setCreateOpen(false)}
          />
        )}

        {columnsOpen && (
          <ColumnsModal
            initial={visibility}
            onSave={(next) => {
              setVisibility(next);
              setColumnsOpen(false);
            }}
            onClose={() => setColumnsOpen(false)}
          />
        )}
      </div>
    </div>
  );
}

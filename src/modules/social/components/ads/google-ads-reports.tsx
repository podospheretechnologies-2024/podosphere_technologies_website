'use client';

import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import type { AdsOverviewDateInput } from '../../hooks/use-ads';
import { useGoogleAdsReport } from '../../hooks/use-google-ads';
import { savedNoteProps } from '../../hooks/use-saved';
import type {
  GoogleAdsCampaignItem,
  GoogleAdsReport,
  GoogleAdsReportRows,
  GoogleAdsReportView,
} from '../../types/google-ads';
import type { AdsChange } from './ads-change-dialog';
import {
  count,
  GoogleAdsTable,
  money,
  NameCell,
  StatusPill,
  type GoogleAdsColumn,
} from './google-ads-table';
import { SavedNote } from './saved-note';

/** The tabs after the overview. Each one is read only when it is opened. */
export const GOOGLE_ADS_TABS = [
  { id: 'search_terms', label: 'Search terms' },
  { id: 'keywords', label: 'Keywords' },
  { id: 'breakdown', label: 'Breakdown' },
  { id: 'campaigns', label: 'Campaign numbers' },
  { id: 'conversions', label: 'Conversions' },
  { id: 'recommendations', label: 'Google suggests' },
  { id: 'leads', label: 'Form answers' },
] as const;

export type GoogleAdsTab = (typeof GOOGLE_ADS_TABS)[number]['id'];

const BREAKDOWNS = [
  { id: 'devices', label: 'Device' },
  { id: 'places', label: 'Place' },
  { id: 'hours', label: 'Hour of the day' },
  { id: 'ages', label: 'Age' },
  { id: 'genders', label: 'Gender' },
] as const;

const TITLES: Record<GoogleAdsReportView, string> = {
  search_terms: 'What people searched for',
  keywords: 'Keywords',
  devices: 'By device',
  places: 'By city',
  hours: 'By hour of the day',
  ages: 'By age',
  genders: 'By gender',
  campaigns: 'Campaign numbers',
  conversions: 'Conversions by action',
  recommendations: 'What Google suggests',
  leads: 'Answers from lead forms',
};

const TERM_STATUS: Record<string, string> = {
  ADDED: 'Added',
  EXCLUDED: 'Excluded',
  ADDED_EXCLUDED: 'Added and excluded',
  NONE: 'None',
};

const MATCHES: Record<string, string> = { EXACT: 'Exact', PHRASE: 'Phrase', BROAD: 'Broad' };
const match = (type: string | null) => (type ? (MATCHES[type] ?? type.toLowerCase()) : null);

const orDash = (value: number | null, show: (value: number) => string) =>
  value === null ? '–' : show(value);
const percent = (value: number | null) => orDash(value, (share) => `${(share * 100).toFixed(1)}%`);
const decimal = (value: number) =>
  new Intl.NumberFormat('en-IN', { maximumFractionDigits: 1 }).format(value);

/** Google does not give shares below 10% or losses above 90% exactly: 0.0999 and 0.9001. */
export function shareText(value: number | null): string {
  if (value === null) return '–';
  if (value < 0.1 && value > 0.0998) return 'Below 10%';
  if (value > 0.9 && value < 0.9002) return 'Above 90%';
  return percent(value);
}

/** "+12 clicks, +₹300 spend, +1.2 conversions a week", without what does not change. */
export function effectText(
  effect: GoogleAdsReportRows['recommendations']['effect'],
  currency: string
): string {
  if (!effect) return 'No estimate';
  const signed = (value: number, text: string) => `${value > 0 ? '+' : '−'}${text}`;
  const parts = [
    effect.clicks && signed(effect.clicks, `${decimal(Math.abs(effect.clicks))} clicks`),
    effect.spend && signed(effect.spend, `${money(Math.abs(effect.spend), currency)} spend`),
    effect.conversions &&
      signed(effect.conversions, `${decimal(Math.abs(effect.conversions))} conversions`),
  ].filter(Boolean);
  return parts.length ? `${parts.join(', ')} a week` : 'No estimate';
}

type NumberRow = Pick<
  GoogleAdsReportRows['devices'],
  'spend' | 'clicks' | 'conversions' | 'costPerConversion'
>;

const numberColumns = (currency: string): GoogleAdsColumn<NumberRow>[] => [
  { label: 'Spend', cell: (row) => money(row.spend, currency) },
  { label: 'Clicks', cell: (row) => count(row.clicks) },
  { label: 'Conv.', cell: (row) => decimal(row.conversions) },
  {
    label: 'Cost / conv.',
    cell: (row) => orDash(row.costPerConversion, (value) => money(value, currency)),
  },
];

const inAdGroup = (row: { campaignName: string; adGroupName: string }) =>
  [row.campaignName, row.adGroupName].filter(Boolean).join(' · ');

interface TableProps<V extends GoogleAdsReportView> {
  view: V;
  report: GoogleAdsReport<V>;
  currency: string;
  /** Names for the campaign ids that Google gives with its suggestions. */
  campaigns: GoogleAdsCampaignItem[];
  /** Only for admins. */
  onChange?: (change: AdsChange) => void;
}

const COLUMNS: {
  [V in GoogleAdsReportView]: (
    props: Omit<TableProps<V>, 'view' | 'report'>
  ) => GoogleAdsColumn<GoogleAdsReportRows[V]>[];
} = {
  search_terms: ({ currency, onChange }) => [
    {
      label: 'Search term',
      text: true,
      cell: (row) => <NameCell name={row.term} sub={inAdGroup(row)} />,
    },
    {
      label: 'Keyword',
      text: true,
      cell: (row) => (
        <NameCell
          name={row.keyword ?? '–'}
          sub={[match(row.matchType), row.moreKeywords > 0 && `and ${row.moreKeywords} more`]
            .filter(Boolean)
            .join(', ')}
        />
      ),
    },
    { label: 'Status', text: true, cell: (row) => TERM_STATUS[row.status] ?? 'Not known' },
    ...numberColumns(currency),
    ...(onChange
      ? [
          {
            label: 'Action',
            cell: (row: GoogleAdsReportRows['search_terms']) =>
              row.status.includes('EXCLUDED') || !row.campaignId || !row.adGroupId ? null : (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    onChange({
                      type: 'exclude',
                      term: row.term,
                      isKeyword: row.status === 'ADDED',
                      campaign: { id: row.campaignId, name: row.campaignName },
                      adGroup: { id: row.adGroupId, name: row.adGroupName },
                    })
                  }
                >
                  Exclude
                </Button>
              ),
          },
        ]
      : []),
  ],
  keywords: ({ currency }) => [
    {
      label: 'Keyword',
      text: true,
      cell: (row) => <NameCell name={row.text} sub={inAdGroup(row)} />,
    },
    { label: 'Match', text: true, cell: (row) => match(row.matchType) },
    { label: 'Status', text: true, cell: (row) => <StatusPill status={row.status} /> },
    { label: 'Quality score', cell: (row) => orDash(row.qualityScore, (score) => `${score} / 10`) },
    ...numberColumns(currency),
  ],
  devices: splitColumns('Device'),
  places: splitColumns('City'),
  hours: splitColumns('Hour'),
  ages: splitColumns('Age'),
  genders: splitColumns('Gender'),
  campaigns: ({ currency }) => [
    {
      label: 'Campaign',
      text: true,
      cell: (row) => <NameCell name={row.name} sub={row.bidStrategy} />,
    },
    { label: 'Status', text: true, cell: (row) => <StatusPill status={row.status} /> },
    {
      label: 'Budget',
      text: true,
      cell: (row) => (row.sharedBudget === null ? '–' : row.sharedBudget ? 'Shared' : 'Its own'),
    },
    { label: 'Spend', cell: (row) => money(row.spend, currency) },
    { label: 'Conv. value', cell: (row) => money(row.conversionValue, currency) },
    { label: 'ROAS', cell: (row) => orDash(row.roas, (value) => `${value.toFixed(2)}x`) },
    { label: 'Conv. rate', cell: (row) => percent(row.conversionRate) },
    { label: 'Search share', cell: (row) => shareText(row.impressionShare) },
    { label: 'Lost to budget', cell: (row) => shareText(row.lostToBudget) },
    { label: 'Lost to rank', cell: (row) => shareText(row.lostToRank) },
  ],
  conversions: ({ currency }) => [
    {
      label: 'Action',
      text: true,
      cell: (row) => <NameCell name={row.action} sub={row.category} />,
    },
    { label: 'Conversions', cell: (row) => decimal(row.conversions) },
    { label: 'Value', cell: (row) => money(row.value, currency) },
  ],
  recommendations: ({ currency, campaigns }) => [
    { label: 'Suggestion', text: true, cell: (row) => <NameCell name={row.type} /> },
    {
      label: 'Campaign',
      text: true,
      cell: (row) =>
        row.campaignIds
          .map((id) => campaigns.find((item) => item.id === id)?.name ?? `Campaign ${id}`)
          .join(', ') || 'Whole account',
    },
    {
      label: 'What Google expects',
      text: true,
      cell: (row) => effectText(row.effect, currency),
    },
  ],
  leads: () => [
    { label: 'Sent', text: true, cell: (row) => row.submittedAt ?? '–' },
    { label: 'Campaign', text: true, cell: (row) => row.campaignName ?? '–' },
    {
      label: 'Answers',
      text: true,
      cell: (row) => (
        <dl className="space-y-0.5">
          {row.answers.map((item, index) => (
            <div key={index} className="break-words">
              <dt className="text-muted-foreground inline text-xs">{item.question}: </dt>
              <dd className="inline">{item.answer}</dd>
            </div>
          ))}
        </dl>
      ),
    },
  ],
};

function splitColumns(label: string) {
  return ({
    currency,
  }: {
    currency: string;
  }): GoogleAdsColumn<GoogleAdsReportRows['devices']>[] => [
    { label, text: true, cell: (row) => <NameCell name={row.label} /> },
    ...numberColumns(currency),
  ];
}

export function GoogleAdsReportTable<V extends GoogleAdsReportView>({
  view,
  report,
  ...props
}: TableProps<V>) {
  return (
    <GoogleAdsTable
      title={TITLES[view]}
      rows={report.rows}
      rowKey={(_row, index) => String(index)}
      columns={COLUMNS[view](props)}
      note={
        view === 'recommendations'
          ? [
              'From Google itself. Nothing is applied from here: do that in Google Ads.',
              report.note,
            ]
              .filter(Boolean)
              .join(' ')
          : report.note
      }
    />
  );
}

/** One tab: reads its table and shows it. */
export function GoogleAdsReportTab({
  tab,
  accountId,
  date,
  ...props
}: Omit<TableProps<GoogleAdsReportView>, 'view' | 'report'> & {
  tab: GoogleAdsTab;
  accountId: string;
  date: AdsOverviewDateInput;
}) {
  const [split, setSplit] = useState<(typeof BREAKDOWNS)[number]['id']>('devices');
  const view = tab === 'breakdown' ? split : tab;
  const saved = useGoogleAdsReport(accountId, view, date);
  const { data, error } = saved;
  return (
    <div className="space-y-3">
      {tab === 'breakdown' && (
        <div className="flex flex-wrap items-center gap-1">
          {BREAKDOWNS.map((item) => (
            <Button
              key={item.id}
              size="sm"
              variant={split === item.id ? 'primary' : 'secondary'}
              onClick={() => setSplit(item.id)}
            >
              {item.label}
            </Button>
          ))}
        </div>
      )}
      {data && <SavedNote {...savedNoteProps(saved)} />}
      {error && !data && (
        <p
          role="alert"
          className="border-danger/40 bg-danger/10 text-danger rounded-xl border px-3 py-2.5 text-sm"
        >
          {error.message}{' '}
          <button
            type="button"
            className="underline"
            disabled={saved.isValidating}
            onClick={() => void saved.mutate()}
          >
            {saved.isValidating ? 'Loading…' : 'Try again'}
          </button>
        </p>
      )}
      {!data && !error && (
        <p className="text-muted-foreground text-sm">
          Loading the table. The first time Google is asked, which can take a moment.
        </p>
      )}
      {data && <GoogleAdsReportTable key={view} view={view} report={data} {...props} />}
    </div>
  );
}

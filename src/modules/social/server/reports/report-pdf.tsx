import type { Styles } from '@react-pdf/renderer';
import type { MoneyPart } from '../../lib/money-parts';

type PdfRenderer = typeof import('@react-pdf/renderer');

/** The same numbers for the month before; null = not saved then. */
export interface PreviousMonth {
  /** "November 2026" */
  label: string;
  publishedPosts: number | null;
  leads: number | null;
  inboxThreads: number | null;
  socialReach: number | null;
  socialImpressions: number | null;
  adSpend: MoneyPart[] | null;
  adImpressions: number | null;
  adClicks: number | null;
  adLeads: number | null;
}

export interface MonthlyReportPdfData {
  clientName: string;
  organizationName: string;
  title: string;
  periodLabel: string;
  body: string;
  /** AI commentary (wins, losses, next steps); null when AI is off. */
  narrative: string | null;
  metrics: {
    publishedPosts: number;
    leads: number;
    inboxThreads: number;
    socialReach: number;
    socialImpressions: number;
    /** One amount per currency; null when the client may not see what the ads cost. */
    adSpend: MoneyPart[] | null;
    adImpressions: number;
    adClicks: number;
    adLeads: number;
  };
  /** Null when nothing was saved for the month before. */
  previous: PreviousMonth | null;
}

const styles = {
  page: {
    padding: 40,
    fontSize: 11,
    fontFamily: 'Helvetica',
    color: '#1a1a1a',
  },
  brand: {
    fontSize: 10,
    letterSpacing: 1.2,
    textTransform: 'uppercase',
    color: '#666666',
    marginBottom: 8,
  },
  title: {
    fontSize: 20,
    fontFamily: 'Helvetica-Bold',
    marginBottom: 4,
  },
  subtitle: {
    fontSize: 11,
    color: '#555555',
    marginBottom: 24,
  },
  sectionTitle: {
    fontSize: 13,
    fontFamily: 'Helvetica-Bold',
    marginTop: 16,
    marginBottom: 8,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  metric: {
    width: '48%',
    borderWidth: 1,
    borderColor: '#e5e5e5',
    padding: 10,
    marginBottom: 4,
  },
  metricLabel: {
    fontSize: 9,
    color: '#666666',
    marginBottom: 4,
  },
  metricValue: {
    fontSize: 16,
    fontFamily: 'Helvetica-Bold',
  },
  comparedWith: {
    fontSize: 9,
    color: '#666666',
    marginBottom: 8,
  },
  metricBefore: {
    fontSize: 9,
    color: '#666666',
    marginTop: 3,
  },
  body: {
    marginTop: 8,
    lineHeight: 1.5,
  },
  footer: {
    position: 'absolute',
    bottom: 28,
    left: 40,
    right: 40,
    fontSize: 8,
    color: '#999999',
  },
} satisfies Styles;

function formatNumber(value: number): string {
  return new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(value);
}

/** "Rs", because the PDF's built-in font has no rupee sign. */
export function formatMoney(parts: MoneyPart[]): string {
  if (!parts.length) return 'Rs 0';
  return parts
    .map(
      ({ currency, amount }) => `${currency === 'INR' ? 'Rs' : currency} ${formatNumber(amount)}`
    )
    .join(' + ');
}

/** ", +20%"; empty when there is nothing to compare with. "-" because the font has no minus sign. */
function change(now: number, before: number): string {
  if (before <= 0) return '';
  const percent = Math.round((now / before - 1) * 100);
  return `, ${percent > 0 ? '+' : ''}${percent}%`;
}

/** "Month before: 120, +20%"; null when the number was not saved then. */
export function beforeText(now: number, before: number | null | undefined): string | null {
  if (before === null || before === undefined) return null;
  return `Month before: ${formatNumber(before)}${change(now, before)}`;
}

/** A percentage only when both months have one amount in the same currency. */
export function beforeMoneyText(now: MoneyPart[], before: MoneyPart[] | null | undefined) {
  if (!before?.length) return null;
  const same = now.length === 1 && before.length === 1 && now[0].currency === before[0].currency;
  return `Month before: ${formatMoney(before)}${same ? change(now[0].amount, before[0].amount) : ''}`;
}

function MonthlyClientReportDocument({
  data,
  pdf: { Document, Page, Text, View },
}: {
  data: MonthlyReportPdfData;
  pdf: PdfRenderer;
}) {
  const { metrics, previous } = data;
  const card = (
    label: string,
    key:
      | 'publishedPosts'
      | 'leads'
      | 'inboxThreads'
      | 'socialReach'
      | 'socialImpressions'
      | 'adImpressions'
  ) => [label, formatNumber(metrics[key]), beforeText(metrics[key], previous?.[key])] as const;
  const clicks = previous?.adClicks ?? null;
  const cards = [
    card('Published posts', 'publishedPosts'),
    card('Leads', 'leads'),
    card('Chats and comments', 'inboxThreads'),
    card('People reached', 'socialReach'),
    card('Times shown', 'socialImpressions'),
    ...(metrics.adSpend
      ? [
          [
            'Ad spend',
            formatMoney(metrics.adSpend),
            beforeMoneyText(metrics.adSpend, previous?.adSpend),
          ] as const,
        ]
      : []),
    card('Ads: times shown', 'adImpressions'),
    [
      'Ads: clicks / leads',
      `${formatNumber(metrics.adClicks)} / ${formatNumber(metrics.adLeads)}`,
      clicks === null
        ? null
        : `Month before: ${formatNumber(clicks)} / ${formatNumber(previous?.adLeads ?? 0)}`,
    ],
  ] as const;
  return (
    <Document title={data.title} author="Podosphere">
      <Page size="A4" style={styles.page}>
        <Text style={styles.brand}>Podosphere</Text>
        <Text style={styles.title}>{data.title}</Text>
        <Text style={styles.subtitle}>
          {data.clientName} · {data.organizationName} · {data.periodLabel}
        </Text>

        <Text style={styles.sectionTitle}>Period snapshot</Text>
        {previous && <Text style={styles.comparedWith}>Compared with {previous.label}</Text>}
        <View style={styles.grid}>
          {cards.map(([label, value, before]) => (
            <View key={label} style={styles.metric}>
              <Text style={styles.metricLabel}>{label}</Text>
              <Text style={styles.metricValue}>{value}</Text>
              {before && <Text style={styles.metricBefore}>{before}</Text>}
            </View>
          ))}
        </View>

        <Text style={styles.sectionTitle}>Summary</Text>
        <Text style={styles.body}>{data.body}</Text>

        {data.narrative ? (
          <>
            <Text style={styles.sectionTitle}>What this means</Text>
            <Text style={styles.body}>{data.narrative}</Text>
          </>
        ) : null}

        <Text style={styles.footer}>
          Generated from Podosphere MySQL aggregates. Figures are not live Meta API pulls.
        </Text>
      </Page>
    </Document>
  );
}

export async function renderMonthlyClientReport(data: MonthlyReportPdfData): Promise<Buffer> {
  // import(), not a top-level import: the PDF library is ESM only and tsx would load it as CommonJS.
  const pdf = await import('@react-pdf/renderer');
  return pdf.renderToBuffer(<MonthlyClientReportDocument data={data} pdf={pdf} />);
}

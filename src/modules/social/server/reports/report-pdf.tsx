import type { Styles } from '@react-pdf/renderer';
import type { MoneyPart } from '../../lib/money-parts';

type PdfRenderer = typeof import('@react-pdf/renderer');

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
    .map(({ currency, amount }) => `${currency === 'INR' ? 'Rs' : currency} ${formatNumber(amount)}`)
    .join(' + ');
}

function MonthlyClientReportDocument({
  data,
  pdf: { Document, Page, Text, View },
}: {
  data: MonthlyReportPdfData;
  pdf: PdfRenderer;
}) {
  const { metrics } = data;
  return (
    <Document title={data.title} author="Podosphere">
      <Page size="A4" style={styles.page}>
        <Text style={styles.brand}>Podosphere</Text>
        <Text style={styles.title}>{data.title}</Text>
        <Text style={styles.subtitle}>
          {data.clientName} · {data.organizationName} · {data.periodLabel}
        </Text>

        <Text style={styles.sectionTitle}>Period snapshot</Text>
        <View style={styles.grid}>
          <View style={styles.metric}>
            <Text style={styles.metricLabel}>Published posts</Text>
            <Text style={styles.metricValue}>{formatNumber(metrics.publishedPosts)}</Text>
          </View>
          <View style={styles.metric}>
            <Text style={styles.metricLabel}>Leads</Text>
            <Text style={styles.metricValue}>{formatNumber(metrics.leads)}</Text>
          </View>
          <View style={styles.metric}>
            <Text style={styles.metricLabel}>Chats and comments</Text>
            <Text style={styles.metricValue}>{formatNumber(metrics.inboxThreads)}</Text>
          </View>
          <View style={styles.metric}>
            <Text style={styles.metricLabel}>People reached</Text>
            <Text style={styles.metricValue}>{formatNumber(metrics.socialReach)}</Text>
          </View>
          <View style={styles.metric}>
            <Text style={styles.metricLabel}>Times shown</Text>
            <Text style={styles.metricValue}>{formatNumber(metrics.socialImpressions)}</Text>
          </View>
          {metrics.adSpend ? (
            <View style={styles.metric}>
              <Text style={styles.metricLabel}>Ad spend</Text>
              <Text style={styles.metricValue}>{formatMoney(metrics.adSpend)}</Text>
            </View>
          ) : null}
          <View style={styles.metric}>
            <Text style={styles.metricLabel}>Ads: times shown</Text>
            <Text style={styles.metricValue}>{formatNumber(metrics.adImpressions)}</Text>
          </View>
          <View style={styles.metric}>
            <Text style={styles.metricLabel}>Ads: clicks / leads</Text>
            <Text style={styles.metricValue}>
              {formatNumber(metrics.adClicks)} / {formatNumber(metrics.adLeads)}
            </Text>
          </View>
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

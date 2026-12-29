import type {
  PeriodReport,
  PeriodReportKind,
  ReportFormat,
  ReportSection,
  ReportTable,
} from '../types/period-report';

/** Wording of a daily or weekly report, shared by the page and by "Copy text". */

const SECTION_TITLES: Record<ReportSection, string> = {
  ads: 'Ads',
  posts: 'Posts',
  worked: 'What worked',
  notWorked: 'What did not',
  improved: 'What we improved',
  next: 'Next week',
  needs: 'What we need from you',
};

export const SECTIONS_OF: Record<PeriodReportKind, ReportSection[]> = {
  daily: ['ads', 'posts', 'improved', 'next', 'needs'],
  weekly: ['worked', 'notWorked', 'improved', 'next', 'needs'],
};

export function sectionTitle(
  { kind, periodEnd }: Pick<PeriodReport, 'kind' | 'periodEnd'>,
  section: ReportSection
): string {
  if (section !== 'next' || kind === 'weekly') return SECTION_TITLES[section];
  const next = new Date(parse(periodEnd).getTime() + 24 * 60 * 60 * 1000);
  return `Plan for ${weekday(next.toISOString().slice(0, 10))}`;
}

export function formatValue(value: number | null, format: ReportFormat, currency: string): string {
  if (value === null) return '–';
  if (format === 'count') return Math.round(value).toLocaleString('en-IN');
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency,
    minimumFractionDigits: format === 'ratio' ? 2 : 0,
    maximumFractionDigits: format === 'ratio' ? 2 : 0,
  }).format(value);
}

/** "+96%"; null when there is nothing to compare with. */
export function changeText(now: number | null, before: number | null): string | null {
  if (now === null || before === null || before <= 0) return null;
  const percent = Math.round((now / before - 1) * 100);
  if (percent === 0) return '0%';
  return `${percent > 0 ? '+' : '−'}${Math.abs(percent)}%`;
}

const parse = (day: string) => new Date(`${day}T00:00:00.000Z`);
const part = (day: string, options: Intl.DateTimeFormatOptions) =>
  parse(day).toLocaleDateString('en-IN', { timeZone: 'UTC', ...options });

export const weekday = (day: string) => part(day, { weekday: 'long' });
/** "Sun 27" */
export const shortDay = (day: string) =>
  `${part(day, { weekday: 'short' })} ${part(day, { day: 'numeric' })}`;
/** "27 Dec" */
export const dayMonth = (day: string) =>
  `${part(day, { day: 'numeric' })} ${part(day, { month: 'short' })}`;

export function periodText({
  kind,
  periodStart,
  periodEnd,
}: Pick<PeriodReport, 'kind' | 'periodStart' | 'periodEnd'>): string {
  const year = periodEnd.slice(0, 4);
  return kind === 'daily'
    ? `${weekday(periodEnd)}, ${dayMonth(periodEnd)} ${year}`
    : `${dayMonth(periodStart)} to ${dayMonth(periodEnd)} ${year}`;
}

function tableText(table: ReportTable, currency: string): string[] {
  return table.rows.map((row) => {
    const [now, ...others] = row.values.map((value) => formatValue(value, row.format, currency));
    const change = table.change ? changeText(row.values[0], row.values[1]) : null;
    const rest = others.map((value, i) => `${table.columns[i + 1]}: ${value}`).join(', ');
    return `${row.label}: ${now} (${rest}${change ? `, ${change}` : ''})`;
  });
}

/** The report as plain text for a chat or an email. The team's notes are never part of it. */
export function reportAsText(report: PeriodReport, clientName: string): string {
  const { kind, facts, lines } = report;
  const blocks: string[][] = [
    [
      `${clientName}: ${kind === 'daily' ? 'daily' : 'weekly'} report, ${periodText(report)}`,
      report.headline,
    ],
    tableText(facts.table, facts.currency),
    ...SECTIONS_OF[kind]
      .filter((section) => lines[section].length > 0)
      .map((section) => [
        `${sectionTitle(report, section)}:`,
        ...lines[section].map((line) => `• ${line}`),
      ]),
    facts.month
      ? [
          `${facts.month.columns[0]} against ${facts.month.columns[1]}:`,
          ...tableText(facts.month, facts.currency),
        ]
      : [],
  ];
  return blocks
    .filter((block) => block.length > 0)
    .map((block) => block.join('\n'))
    .join('\n\n');
}

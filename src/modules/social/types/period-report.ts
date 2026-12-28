/** Daily and weekly client report of the Growth desk (server/growth/period-report.ts). */

export type PeriodReportKind = 'daily' | 'weekly';

export const REPORT_SECTIONS = [
  'ads',
  'posts',
  'worked',
  'notWorked',
  'improved',
  'next',
  'needs',
] as const;
export type ReportSection = (typeof REPORT_SECTIONS)[number];
export type ReportLines = Record<ReportSection, string[]>;

export type ReportFormat = 'money' | 'count' | 'ratio';

export interface ReportRow {
  label: string;
  format: ReportFormat;
  /** One value per column; null = no number for that period, never a stand-in 0. */
  values: (number | null)[];
}

export interface ReportTable {
  columns: string[];
  rows: ReportRow[];
  /** Show how much the first column differs from the second. */
  change: boolean;
}

export interface ReportDays {
  label: string;
  format: ReportFormat;
  /** Same weekday of this week and the week before. */
  days: { day: string; now: number | null; before: number | null }[];
}

/** Everything that comes from saved numbers. Nobody edits it by hand. */
export interface ReportFacts {
  currency: string;
  table: ReportTable;
  days: ReportDays | null;
  /** The month up to the last day of the report, against the same days of the month before. */
  month: ReportTable | null;
  /** Where the numbers come from, in one line. */
  source: string;
}

export interface PeriodReport {
  id: string;
  kind: PeriodReportKind;
  periodStart: string;
  periodEnd: string;
  headline: string;
  facts: ReportFacts;
  lines: ReportLines;
  /** Only for the team: what is missing, late or needs a look. */
  teamNotes: string[];
  status: 'draft' | 'approved';
  approvedBy: string | null;
  approvedAt: string | null;
  madeAt: string;
  /** Changes with every save: an edit or an approval is only taken for the version that was read. */
  version: string;
}

export interface PeriodReportSettings {
  dailyReportAuto: boolean;
  weeklyReportAuto: boolean;
}

export interface PeriodReportsResponse {
  clientName: string;
  reports: PeriodReport[];
  settings: PeriodReportSettings;
  canApprove: boolean;
}

export const INBOX_BULK_ACTIONS = ['close', 'open', 'read', 'unread', 'assign', 'label'] as const;
export type InboxBulkAction = (typeof INBOX_BULK_ACTIONS)[number];

export interface InboxBulkInput {
  /** 1 to 100 thread ids. */
  ids: string[];
  action: InboxBulkAction;
  /** For 'assign'; null = nobody. */
  assigneeId?: string | null;
  /** For 'label'; added, never replaces. */
  label?: string;
}

export interface InboxBulkResult {
  updated: number;
  skipped: number;
}

export interface InboxReportRow {
  /** Client id, or platform. */
  key: string;
  name: string;
  /** Times a person started waiting. */
  questions: number;
  answeredByTeam: number;
  /** First answer was an automatic one. */
  answeredAuto: number;
  /** Still without an answer now. */
  waiting: number;
  /** Team answers only. */
  medianMinutes: number | null;
  /** Team answers inside the target hours. */
  withinTargetPercent: number | null;
}

export interface InboxReport {
  days: 7 | 30;
  from: string;
  to: string;
  /** DEFAULT_INBOX_SLA_HOURS */
  targetHours: number;
  /** key 'all' */
  total: InboxReportRow;
  byClient: InboxReportRow[];
  byPlatform: InboxReportRow[];
  byDay: { date: string; questions: number; answeredByTeam: number }[];
  /** True when the range held more messages than are read at once (20,000). */
  partial: boolean;
}

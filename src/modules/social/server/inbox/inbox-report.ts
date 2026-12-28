import { UNASSIGNED_CLIENT_SCOPE } from '@/shared/config/client-scope';
import { addLocalDays, fromLocal, localDayKey, toLocal } from '@/shared/lib/zoned-time';
import type { InboxReport, InboxReportRow } from '../../types/inbox-tools';
import { commentNeedsReply } from './inbox-sla';

export interface ReportThread {
  platform: string;
  kind: string | null;
  status: string;
  hiddenAt: Date | null;
  closedAt: Date | null;
  customerId: string | null;
  customer: { name: string } | null;
}

export interface ReportMessage {
  threadId: string;
  direction: string;
  kind: string | null;
  sentBy: string | null;
  body: string;
  createdAt: Date;
  thread: ReportThread;
}

/** One time a person started to wait, and how that ended so far. */
interface Wait {
  thread: ReportThread;
  startedAt: Date;
  answer: { by: 'team' | 'auto'; minutes: number } | null;
}

const PLATFORM_NAMES: Record<string, string> = {
  instagram: 'Instagram',
  facebook: 'Facebook',
  website: 'Website',
};

export interface ReportDay {
  /** YYYY-MM-DD */
  date: string;
  startsAt: Date;
}

/** The last `days` calendar days in `timeZone`, today included, oldest first. */
export function reportDays(days: number, timeZone: string, now: Date): ReportDay[] {
  const today = toLocal(now, timeZone);
  return Array.from({ length: days }, (_, index) => {
    const day = addLocalDays(today, index - days + 1);
    return { date: localDayKey(day), startsAt: fromLocal(day, 0, timeZone) };
  });
}

function startsWait({ direction, kind, body, thread }: ReportMessage): boolean {
  if (direction !== 'inbound') return false;
  return (kind ?? thread.kind) !== 'comment' || commentNeedsReply(body);
}

/** `messages` must be in time order. */
function findWaits(messages: ReportMessage[]): Wait[] {
  const waits: Wait[] = [];
  const running = new Map<string, Wait>();
  for (const message of messages) {
    const { threadId, thread, createdAt } = message;
    const wait = running.get(threadId);
    if (wait && message.direction === 'outbound') {
      wait.answer = {
        by: message.sentBy === 'auto' ? 'auto' : 'team',
        minutes: (createdAt.getTime() - wait.startedAt.getTime()) / 60_000,
      };
      running.delete(threadId);
    } else if (!wait && startsWait(message)) {
      const started: Wait = { thread, startedAt: createdAt, answer: null };
      running.set(threadId, started);
      waits.push(started);
    }
  }
  return waits;
}

const isStillWaiting = ({ answer, thread }: Wait) =>
  !answer && thread.status === 'open' && !thread.hiddenAt && !thread.closedAt;

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function toRow(key: string, name: string, waits: Wait[], targetHours: number): InboxReportRow {
  const teamMinutes = waits.flatMap(({ answer }) => (answer?.by === 'team' ? answer.minutes : []));
  const usual = median(teamMinutes);
  const inTarget = teamMinutes.filter((minutes) => minutes <= targetHours * 60).length;
  return {
    key,
    name,
    questions: waits.length,
    answeredByTeam: teamMinutes.length,
    answeredAuto: waits.filter(({ answer }) => answer?.by === 'auto').length,
    waiting: waits.filter(isStillWaiting).length,
    medianMinutes: usual === null ? null : Math.round(usual),
    withinTargetPercent: teamMinutes.length
      ? Math.round((inTarget / teamMinutes.length) * 100)
      : null,
  };
}

/** One row per group, the busiest first. */
function toRows(
  waits: Wait[],
  targetHours: number,
  keyOf: (thread: ReportThread) => string,
  nameOf: (thread: ReportThread) => string
): InboxReportRow[] {
  const groups = new Map<string, Wait[]>();
  for (const wait of waits) {
    const key = keyOf(wait.thread);
    const group = groups.get(key);
    if (group) group.push(wait);
    else groups.set(key, [wait]);
  }
  return [...groups]
    .map(([key, group]) => toRow(key, nameOf(group[0].thread), group, targetHours))
    .sort((a, b) => b.questions - a.questions || a.name.localeCompare(b.name));
}

/** Counts how fast people got an answer. `messages` must be in time order. */
export function buildInboxReport(
  messages: ReportMessage[],
  { days, targetHours }: { days: ReportDay[]; targetHours: number }
): Pick<InboxReport, 'total' | 'byClient' | 'byPlatform' | 'byDay'> {
  const waits = findWaits(messages);
  return {
    total: toRow('all', 'All', waits, targetHours),
    byClient: toRows(
      waits,
      targetHours,
      ({ customerId }) => customerId ?? UNASSIGNED_CLIENT_SCOPE,
      ({ customer }) => customer?.name ?? 'No client'
    ),
    byPlatform: toRows(
      waits,
      targetHours,
      ({ platform }) => platform,
      ({ platform }) => PLATFORM_NAMES[platform] ?? platform
    ),
    // An answer counts on the day of its question, so no day has more answers than questions.
    byDay: days.map(({ date, startsAt }, index) => {
      const next = days[index + 1]?.startsAt;
      const asked = waits.filter(
        ({ startedAt }) => startedAt >= startsAt && (!next || startedAt < next)
      );
      return {
        date,
        questions: asked.length,
        answeredByTeam: asked.filter(({ answer }) => answer?.by === 'team').length,
      };
    }),
  };
}

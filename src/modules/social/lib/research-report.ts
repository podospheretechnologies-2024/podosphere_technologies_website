/** The report and the calendar ideas in the browser: requests, and words for the screen. */
import { apiFetch } from '@/shared/lib/fetcher';
import { PLAN_FORMAT_LABELS, RESEARCH_API_ROUTE, RESEARCH_LIMITS } from '../config/research';
import type {
  AccountNumbers,
  FindingArea,
  PlanPost,
  ReportFinding,
  ReportNumbers,
  ReportSource,
  ResearchCost,
  ResearchReport,
} from '../types/research';
import { keyOwner, pageLink, usd } from './ai-team.client';

/* ---------- Requests ---------- */

/** The client is named in the address, so it is the one on screen in every open tab. */
const url = (clientId: string, path: string) =>
  `${RESEARCH_API_ROUTE}${path}?${new URLSearchParams({ client: clientId })}`;

export const reportUrl = (clientId: string) => url(clientId, '/report');
export const calendarUrl = (clientId: string) => url(clientId, '/calendar');
export const researchCostUrl = (clientId: string) => url(clientId, '/cost');

function send<T = void>(address: string, method: 'POST' | 'PATCH', body: unknown): Promise<T> {
  return apiFetch<T>(address, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export const startReport = (clientId: string, input: { topics: string[]; wish: string }) =>
  send(reportUrl(clientId), 'POST', {
    topics: input.topics,
    wish: input.wish.trim() || undefined,
  });

export const keepReportIdeas = (clientId: string, kept: string[]) =>
  send(reportUrl(clientId), 'PATCH', { kept });

export const startCalendar = (
  clientId: string,
  input: { from: string; weeks: number; perWeek: number; wish: string }
) => send(calendarUrl(clientId), 'POST', { ...input, wish: input.wish.trim() || undefined });

/** What a person can change in a planned post. */
export type PlanPostWords = Pick<PlanPost, 'day' | 'caption' | 'brief'>;

/** `was` is what the change was made to; the server refuses it when that is no longer there. */
export const editPlanPost = (
  clientId: string,
  change: Pick<PlanPost, 'id'> & PlanPostWords & { was: PlanPostWords }
) => send(calendarUrl(clientId), 'PATCH', change);

export const makePlanDrafts = (clientId: string, ids: string[], integrationIds: string[]) =>
  send<{ made: number; skipped: string[] }>(url(clientId, '/calendar/drafts'), 'POST', {
    ids,
    integrationIds,
  });

/* ---------- Words on the screen ---------- */

/** What a press costs, said before the press. */
export function pressCost(amount: number, cost: Pick<ResearchCost, 'aiReady' | 'clientKey'>) {
  return cost.aiReady
    ? `One press costs about ${usd(amount)}, on ${keyOwner(cost)}.`
    : 'This client has no AI key, so the work goes into the work file. No cost.';
}

/** One topic per line, as typed. */
export function readTopics(text: string): { topics: string[]; problem: string | null } {
  const topics = [
    ...new Set(
      text
        .split('\n')
        .map((line) => line.replace(/\s+/g, ' ').trim())
        .filter(Boolean)
    ),
  ];
  const long = topics.find((topic) => topic.length > RESEARCH_LIMITS.topic);
  return {
    topics,
    problem:
      topics.length > RESEARCH_LIMITS.topics
        ? `At most ${RESEARCH_LIMITS.topics} topics. Remove a line.`
        : long
          ? `Make this topic shorter: "${long.slice(0, 40)}..."`
          : null,
  };
}

export const AREA_LABELS: Record<FindingArea, string> = {
  ours: 'Ours',
  competitors: 'Competitors',
  market: 'Market',
  gap: 'What is missing',
};

export function findingGroups(findings: readonly ReportFinding[]) {
  return (Object.keys(AREA_LABELS) as FindingArea[])
    .map((area) => ({
      area,
      label: AREA_LABELS[area],
      findings: findings.filter((finding) => finding.area === area),
    }))
    .filter((group) => group.findings.length > 0);
}

/** A source as a safe link, or as words when it has no page. */
export function sourceLink({ label, url: address }: ReportSource): {
  label: string;
  href: string | null;
} {
  return { label, href: (address && pageLink(address)?.href) || null };
}

const number = (value: number) => value.toLocaleString('en-IN', { maximumFractionDigits: 1 });
const KINDS = { reel: 'Reels', carousel: 'Carousels', picture: 'Pictures' } as const;

/** The columns of the numbers table; "Not given" where Instagram does not say it. */
export const NUMBER_COLUMNS: { label: string; value: (numbers: AccountNumbers) => string }[] = [
  {
    label: 'Followers',
    value: ({ followers }) => (followers === null ? 'Not given' : number(followers)),
  },
  {
    label: 'Posts a week',
    value: ({ postsPerWeek }) => (postsPerWeek === null ? 'Too few' : number(postsPerWeek)),
  },
  {
    label: 'Likes and comments, usual post',
    value: ({ usual }) => (usual === null ? 'Not given' : number(usual)),
  },
  {
    label: 'Per 100 followers',
    value: ({ usualRate }) => (usualRate === null ? 'Not given' : number(usualRate)),
  },
  {
    label: 'Works best',
    value: ({ bestKind }) => (bestKind ? KINDS[bestKind] : 'Too few posts'),
  },
];

const DAY = { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' } as const;
/** "Mon, 4 Jan" from '2027-01-04' */
export const planDayLabel = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString('en-IN', DAY);

const numbersText = ({ accounts }: ReportNumbers) =>
  accounts.flatMap(({ handle, isOurs, numbers }) =>
    numbers
      ? [
          `${handle}${isOurs ? ' (ours)' : ''}: ${NUMBER_COLUMNS.map(
            ({ label, value }) => `${label.toLowerCase()} ${value(numbers).toLowerCase()}`
          ).join(', ')}`,
        ]
      : []
  );

/** The whole report as plain text, for a mail or a chat. */
export function reportText(report: ResearchReport, client: string, date: string): string {
  const part = (title: string, lines: readonly string[]) =>
    lines.length > 0 ? [`${title}\n${lines.join('\n')}`] : [];
  return [
    `Research report: ${client}, ${date}`,
    ...(report.summary ? [report.summary] : []),
    ...part(`Numbers of the last ${report.numbers.days} days`, numbersText(report.numbers)),
    ...findingGroups(report.findings).flatMap(({ label, findings }) =>
      part(
        label,
        findings.map(
          ({ what, soWhat, isSeen, sources }) =>
            `- ${isSeen ? '' : 'Guess: '}${what}${soWhat ? ` ${soWhat}` : ''}\n  Based on: ${sources
              .map(({ label: name, url: address }) => (address ? `${name} (${address})` : name))
              .join('; ')}`
        )
      )
    ),
    ...part(
      'Mix for the coming month',
      report.mix.map(
        ({ format, percent, why }) =>
          `- ${PLAN_FORMAT_LABELS[format]}: ${percent}%.${why ? ` ${why}` : ''}`
      )
    ),
    ...part(
      'Ideas',
      report.ideas.map(
        ({ title, ourVersion, format }) =>
          `- ${title}${format ? ` (${PLAN_FORMAT_LABELS[format].toLowerCase()})` : ''}: ${ourVersion}`
      )
    ),
    'Written by AI from the sources named. News search by the GDELT Project, https://www.gdeltproject.org',
  ].join('\n\n');
}

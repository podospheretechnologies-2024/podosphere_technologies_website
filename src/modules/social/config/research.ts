/**
 * The Research page: what a team gives about a client, its competitors and reels, and what the AI
 * makes of it. Work of the AI team, so it is there only where an admin switched that on. Client-safe.
 */
import type { MadeFormat } from './ai-team';

export const RESEARCH_API_ROUTE = '/api/social/research';

export const RESEARCH_TABS = [
  { id: 'data', label: '1. Client data' },
  { id: 'competitors', label: '2. Competitors' },
  { id: 'reels', label: '3. Reels' },
  { id: 'report', label: '4. Report' },
  { id: 'calendar', label: '5. Calendar ideas' },
] as const;
export type ResearchTab = (typeof RESEARCH_TABS)[number]['id'];

export function parseResearchTab(value: string | null | undefined): ResearchTab {
  return RESEARCH_TABS.find((tab) => tab.id === value)?.id ?? 'data';
}

// ------------------------------------------------------------------------------- client data

export const SOURCE_LIMITS = {
  /** Per client. */
  count: 40,
  title: 120,
  /** Characters kept of one source; about 25 pages. */
  text: 60_000,
  fileBytes: 15 * 1024 * 1024,
} as const;

/** What can be read as text, by the end of the file name. */
export const SOURCE_FILE_TYPES = ['pdf', 'csv', 'txt', 'md'] as const;
export const SOURCE_FILE_ACCEPT = SOURCE_FILE_TYPES.map((type) => `.${type}`).join(',');

// -------------------------------------------------------------------------------- competitors

/** Days of posts that the numbers are made of. */
export const COMPARE_DAYS = 90;

// -------------------------------------------------------------------------------------- reels

export const REEL_LIMITS = {
  /** Kept per client. The oldest has to be removed by hand before a new one. */
  count: 60,
  seconds: 180,
  bytes: 100 * 1024 * 1024,
  /** Private copies are deleted after this many days; the breakdown stays. */
  keepDays: 7,
  /** Private copies of all clients of a workspace together; the server's disk is small. */
  workspaceBytes: 2 * 1024 * 1024 * 1024,
  shots: 40,
} as const;

// ----------------------------------------------------------------------------------- calendar

export const PLAN_WEEKS = [1, 2, 4] as const;
export const PLAN_POSTS_PER_WEEK = [2, 3, 4, 5, 6] as const;
export const PLAN_MAX_POSTS = 20;

export const RESEARCH_LIMITS = {
  wish: 500,
  /** Words to look up in the news. */
  topics: 5,
  topic: 60,
  findings: 18,
  ideas: 10,
} as const;

/** What a format is called on this page. A reel is a script here, a person films it. */
export const PLAN_FORMAT_LABELS: Record<MadeFormat, string> = {
  carousel: 'Carousel',
  picture: 'Picture',
  reel: 'Reel',
};

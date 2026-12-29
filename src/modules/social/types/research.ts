import type { MadeFormat } from '../config/ai-team';
import type { ResearchIdea, TeamJobInfo, TeamReelScript } from './ai-team';

// -------------------------------------------------------------------------------- client data

export interface ResearchSourceItem {
  id: string;
  kind: 'NOTE' | 'LINK' | 'FILE';
  title: string;
  url: string | null;
  /** The first lines, so that people see what was read. */
  start: string;
  characters: number;
  note: string | null;
  createdAt: string;
}

/** What Podo Social knows about the client without anybody adding it. */
export interface KnownFact {
  key: 'brand' | 'posts' | 'reels' | 'competitors' | 'trends';
  label: string;
  /** In words, e.g. "84 posts of the last 90 days". */
  line: string;
  isThere: boolean;
  /** Page where it is filled in. */
  href: string;
}

export interface ResearchDataOverview {
  sources: ResearchSourceItem[];
  known: KnownFact[];
}

/** One source with all of its text, to read it or to change a note. */
export interface ResearchSourceDetail {
  id: string;
  kind: ResearchSourceItem['kind'];
  title: string;
  url: string | null;
  text: string;
}

// -------------------------------------------------------------------------------- competitors

export interface AccountNumbers {
  /** Null when Instagram does not give it. */
  followers: number | null;
  /** Posts with a date in the last COMPARE_DAYS days, as far as they were read. */
  posts: number;
  postsPerWeek: number | null;
  /** Share of each kind, 0 to 1. */
  mix: { reel: number; carousel: number; picture: number };
  /** The middle value of likes and comments together, per post. */
  usual: number | null;
  /** `usual` per 100 followers. */
  usualRate: number | null;
  /** The kind with the best middle value, when at least 3 posts of it are there. */
  bestKind: 'reel' | 'carousel' | 'picture' | null;
  /** In the workspace's time zone; null with too few posts. */
  bestDay: string | null;
  /** Posts whose likes the account hides. They are not part of `usual` and what follows from it. */
  hiddenLikes?: number;
}

export interface ComparePost {
  text: string | null;
  link: string | null;
  kind: 'reel' | 'carousel' | 'picture';
  likes: number | null;
  comments: number;
  date: string;
}

export interface CompareAccount {
  id: string;
  /** "@name" */
  handle: string;
  isOurs: boolean;
  numbers: AccountNumbers | null;
  top: ComparePost[];
  readAt: string | null;
  /** Why there are no numbers, in words. */
  problem: string | null;
}

export interface CompetitorSite {
  id: string;
  name: string;
  url: string;
}

export interface CompetitorCompare {
  /** An Instagram channel is connected that can look up other accounts. */
  canRead: boolean;
  days: number;
  accounts: CompareAccount[];
  sites: CompetitorSite[];
}

// -------------------------------------------------------------------------------------- reels

/** One piece of a reel between two cuts, in seconds from the start. */
export interface ReelShot {
  from: number;
  to: number;
  /** What is seen. */
  seen: string;
  /** How it is filmed: "close-up, handheld". */
  camera: string;
  /** Words on the screen, as they stand there. */
  screenText: string;
  /** Words that are spoken, as they are said. */
  spoken: string;
  /** Music and other sounds. */
  sound: string;
  /** What this piece does for the reel. A guess. */
  purpose: string;
}

export interface ReelBreakdown {
  summary: string;
  /** Language of the speech, or "" when nobody speaks. */
  language: string;
  hook: { until: number; what: string; why: string };
  shots: ReelShot[];
  audio: { voice: string; music: string; effects: string };
  /** The call at the end, as it is said or shown. */
  callToAction: string;
  /** Guesses of the AI. */
  whyItWorks: string[];
  /** Counted by the app from the shots. */
  pace: { cuts: number; averageSeconds: number };
  /** Seconds of the video the shots cover. */
  seconds: number;
}

/** Our own reel after the example of the format. Our words, our shots, our sound. */
export interface ReelVersion {
  title: string;
  script: TeamReelScript;
  /** What kind of music or sound to use; never the original's. */
  sound: string;
  /** What is needed for filming. */
  needs: string[];
  caption: string;
  hashtags: string[];
  leftOut: string[];
  /** Group of the draft that was made from it. */
  draftGroup: string | null;
}

export interface ReelNumbers {
  views: number | null;
  likes: number | null;
  comments: number | null;
}

export interface ReelStudyItem {
  id: string;
  origin: 'UPLOAD' | 'OWN' | 'COMPETITOR';
  title: string;
  handle: string | null;
  link: string | null;
  numbers: ReelNumbers | null;
  seconds: number | null;
  /** The private copy can still be played, until this ISO time. */
  videoUntil: string | null;
  createdAt: string;
  job: TeamJobInfo | null;
}

export interface ReelStudyDetail extends ReelStudyItem {
  caption: string | null;
  /** What taking this reel apart costs about. */
  usd: number;
  breakdown: ReelBreakdown | null;
  version: { job: TeamJobInfo; result: ReelVersion | null } | null;
}

/** A reel that Meta's API gives us and that can be studied with one press. */
export interface ReelChoice {
  /** "own:<id>" or "competitor:<accountId>:<mediaId>" */
  key: string;
  origin: 'OWN' | 'COMPETITOR';
  handle: string;
  text: string | null;
  link: string;
  thumbnailUrl: string | null;
  date: string;
  numbers: ReelNumbers;
}

export interface ReelOverview {
  studies: ReelStudyItem[];
  choices: ReelChoice[];
  /** A Gemini key is there; only Gemini can watch and listen. */
  canWatch: boolean;
  /** False: the Gemini key of the workspace pays for watching. */
  watchKeyIsClients: boolean;
  /** What a breakdown of 30 seconds costs about. */
  usd30: number;
  /** Our own version is text only, so any AI key can write it. False: it goes into the work file. */
  aiReady: boolean;
  /** False: the key of the workspace pays for our own version. */
  clientKey: boolean;
  versionUsd: number;
}

// ------------------------------------------------------------------------------------- report

export const FINDING_AREAS = ['ours', 'competitors', 'market', 'gap'] as const;
export type FindingArea = (typeof FINDING_AREAS)[number];

export interface ReportSource {
  label: string;
  /** Null for a note or a file of the team. */
  url: string | null;
}

export interface ReportFinding {
  area: FindingArea;
  what: string;
  soWhat: string;
  /** False: the AI concludes it, nobody can read it there. */
  isSeen: boolean;
  sources: ReportSource[];
}

export interface ReportNumbers {
  days: number;
  accounts: Pick<CompareAccount, 'handle' | 'isOurs' | 'numbers'>[];
}

export interface ResearchReport {
  summary: string;
  numbers: ReportNumbers;
  findings: ReportFinding[];
  /** Ideas for posts, given to the planner and the maker when a person ticks them. */
  ideas: ResearchIdea[];
  /** Share of each kind of post in the coming month, in percent, with a reason. */
  mix: { format: MadeFormat; percent: number; why: string }[];
  /** What was read, and what could not be. */
  read: { label: string; note: string | null }[];
  leftOut: number;
}

/** Something the AI will read, before the press. */
export interface WillRead {
  label: string;
  /** Null when it is known only after looking. */
  count: number | null;
}

export interface ReportOverview {
  /** Name of the client. */
  client: string;
  willRead: WillRead[];
  job: TeamJobInfo | null;
  result: ResearchReport | null;
  readAt: string | null;
  /** What to look up, from the brand kit, to start with. */
  topics: string[];
}

// ----------------------------------------------------------------------------------- calendar

export interface PlanPost {
  id: string;
  /** 'YYYY-MM-DD' in the workspace's time zone. */
  day: string;
  format: MadeFormat;
  title: string;
  hook: string;
  caption: string;
  hashtags: string[];
  /** For whoever makes the picture or the video. */
  brief: string;
  /** Why this post, and what it is based on. */
  why: string;
  sources: ReportSource[];
  /** Group of the draft that was made from it. */
  draftGroup: string | null;
}

export interface CalendarPlan {
  posts: PlanPost[];
  leftOut: number;
}

export interface CalendarOverview {
  willRead: WillRead[];
  /** The first day that can get a post: tomorrow in the workspace's time zone. */
  startDay: string;
  /** Titles of the campaign themes in use now and in the next month. */
  themes: string[];
  /** Days of the plan that already have another post of this client. */
  busyDays: string[];
  job: TeamJobInfo | null;
  result: CalendarPlan | null;
  madeAt: string | null;
}

// --------------------------------------------------------------------------------------- page

export interface ResearchCost {
  aiReady: boolean;
  /** False: the key of the workspace pays. */
  clientKey: boolean;
  /** This client's AI team and research together, this month. */
  monthUsd: number;
  reportUsd: number;
  calendarUsd: number;
  versionUsd: number;
}

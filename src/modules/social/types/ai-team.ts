import type {
  AiTeamRole,
  ClientMessageLanguage,
  MadeFormat,
  SlideLayout,
  SlideLook,
} from '../config/ai-team';

/** One slide. Every field is always there; what a layout does not use is empty. */
export interface TeamSlide {
  layout: SlideLayout;
  /** Small label above the title, e.g. "Check 1 of 7". */
  label: string;
  title: string;
  /** Words of the title that stand out. */
  highlight: string;
  text: string;
  /** For "list" and "steps". */
  items: string[];
  /** For "compare". */
  leftLabel: string;
  leftText: string;
  rightLabel: string;
  rightText: string;
}

/** A short script for a person who films it. */
export interface TeamReelScript {
  hook: string;
  scenes: { timecode: string; visual: string; onScreenText: string }[];
  voiceover: string;
  cta: string;
}

/** What the maker made for one post. */
export interface MadePost {
  format: MadeFormat;
  look: SlideLook;
  /** Empty for a reel. */
  slides: TeamSlide[];
  reel: TeamReelScript | null;
  /** Without hashtags. */
  caption: string;
  hashtags: string[];
  /** One per slide. */
  altTexts: string[];
  /** What the checks took out of the answer, in words for the team. */
  leftOut: string[];
}

export interface ReviewFinding {
  /** 0 = the caption or the post as a whole, else the number of the slide. */
  slide: number;
  /** "must": wrong or not allowed. "look": worth a look. */
  weight: 'must' | 'look';
  problem: string;
  fix: string;
  /** Found by a fixed rule of the app or by the AI. */
  by: 'rule' | 'ai';
}

export interface PostReview {
  findings: ReviewFinding[];
  /** False when only the fixed rules looked, because there was no AI. */
  aiLooked: boolean;
}

export type TeamJobState =
  /** Waits for its turn. */
  | 'QUEUED'
  | 'RUNNING'
  /** No AI key: the work is in the next work file. */
  | 'NEEDS_ANSWER'
  /** Made; a person decides. */
  | 'READY'
  /** A person took it. */
  | 'ACCEPTED'
  | 'FAILED';

export interface TeamJobInfo {
  id: string;
  state: TeamJobState;
  /** Why it failed, or what to know about this version, in words for the team. */
  note: string | null;
  /** It will not end by itself; stopping it brings the version from before back. */
  canStop?: boolean;
  /** What the person asked to change. */
  wish: string | null;
  /** The post changed after this was made. */
  outdated: boolean;
  /** ISO time of the last change; also the version of the slide pictures. */
  updatedAt: string;
}

/** Where a post is now, for the list of the month. */
export type TeamPostStep =
  /** On the calendar without anything to show yet. */
  | 'TO_MAKE'
  | 'MAKING'
  /** Made; a person looks at it. */
  | 'TO_CHECK'
  /** Has its pictures or video and can go to the client. */
  | 'READY'
  | 'AT_CLIENT'
  | 'CLIENT_ASKED_CHANGE'
  | 'APPROVED'
  | 'SCHEDULED'
  | 'PUBLISHED'
  /** Starts with [HOLD]: a fact is missing. */
  | 'ON_HOLD'
  | 'FAILED';

export interface TeamPostItem {
  group: string;
  title: string;
  /** ISO time. */
  publishDate: string;
  channels: string[];
  step: TeamPostStep;
  /** What the maker would make, or made. */
  format: MadeFormat;
  hasMedia: boolean;
  /** Why the maker does not touch it; null when it can. */
  locked: string | null;
  made: TeamJobInfo | null;
  review: (TeamJobInfo & { must: number; look: number }) | null;
}

export interface TeamPostDetail extends TeamPostItem {
  /** The text on the calendar now. */
  content: string;
  /** Notes on the picture or video from the plan. */
  brief: string | null;
  media: { url: string; type: 'image' | 'video'; alt: string | null }[];
  madePost: MadePost | null;
  reviewResult: PostReview | null;
}

export interface CompetitorSiteItem {
  id: string;
  name: string;
  url: string;
}

/** Something that was seen on a competitor's page, with where. */
export interface ResearchFinding {
  /** "section", "offer", "tool", "topic" or "format". */
  kind: string;
  what: string;
  /** Names of the sites that have it. */
  who: string[];
  /** Pages it was seen on. */
  sources: string[];
  /** True or false when our client's own website was read too. */
  weHaveIt: boolean | null;
}

export interface ResearchIdea {
  id: string;
  title: string;
  /** What is seen in the market, in our own words. */
  seen: string;
  /** How we do it better, for this brand. */
  ourVersion: string;
  /** For a post, or for the client's website. */
  use: 'post' | 'website';
  format: MadeFormat | null;
  sources: string[];
  /** A person gave it to the planner and the maker. */
  kept: boolean;
}

export interface TeamResearch {
  /** Sites that were read, and those that could not be. */
  read: { name: string; url: string; pages: number; note: string | null }[];
  findings: ResearchFinding[];
  ideas: ResearchIdea[];
  leftOut: number;
}

export interface TeamMessage {
  kind: 'approval' | 'reply';
  language: ClientMessageLanguage;
  text: string;
}

export interface AiTeamRoleState {
  role: AiTeamRole;
  state: 'idle' | 'working' | 'waits' | 'done';
  /** What it does now, or what is ready, in one short line. */
  line: string;
}

/** One thing a person has to do, most urgent first. */
export interface AiTeamWaiting {
  role: AiTeamRole;
  text: string;
}

export interface AiTeamOverview {
  client: { id: string; name: string };
  /** The client's AI key works; without it the work goes through the work file. */
  aiReady: boolean;
  /** False: the AI key is of the workspace, so the agency pays. */
  clientKey: boolean;
  /** This person may read the client's chat; the work file can hold parts of it. */
  canChat: boolean;
  /** 'YYYY-MM' */
  month: string;
  months: string[];
  timeZone: string;
  roles: AiTeamRoleState[];
  waiting: AiTeamWaiting[];
  competitors: CompetitorSiteItem[];
  /** `result` is the last one that was finished, on `readAt` (ISO time), also while a new one runs. */
  research: { job: TeamJobInfo; result: TeamResearch | null; readAt: string | null } | null;
  posts: TeamPostItem[];
  message: { job: TeamJobInfo; result: TeamMessage | null } | null;
  /** The client's Chat tab is open, so a message can be sent there. */
  chatOpen: boolean;
  /** The client wrote last and nobody answered. */
  clientWaits: boolean;
  /** Jobs that wait for the work file. */
  waitingForFile: number;
  cost: {
    /** What this client's AI team used this month, in US dollars, by list prices. */
    monthUsd: number;
    /** What making and checking one post costs about. */
    postUsd: number;
  };
}

export interface AiTeamWorkImport {
  stored: number;
  skipped: string[];
}

/** The instructions a role works with, for people who want to learn from them. */
export interface AiTeamPrompt {
  role: AiTeamRole;
  title: string;
  text: string;
}

export interface AiTeamSwitch {
  /** Name of the client. */
  client: string;
  enabled: boolean;
}

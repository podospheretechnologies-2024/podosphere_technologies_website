import type { CampaignGoal } from '../config/campaign-themes';

export interface CampaignAngle {
  /** Monday of the week, YYYY-MM-DD. */
  monday: string;
  angle: string;
}

export interface CampaignThemeOption {
  title: string;
  /** What people should remember, in one line. */
  message: string;
  /** How the posts open. */
  hook: string;
  cta: string;
  angles: CampaignAngle[];
}

/** How far "Draft the month" is. */
export interface CampaignDrafting {
  status: 'NONE' | 'RUNNING' | 'DONE' | 'STOPPED';
  weeks: number;
  weeksDone: number;
  /** Why it stopped. */
  note: string | null;
}

export interface CampaignThemeItem {
  id: string;
  month: string;
  goal: CampaignGoal;
  focus: string;
  launchDate: string | null;
  status: 'DRAFT' | 'ACTIVE';
  options: CampaignThemeOption[];
  /** The theme in use; null while it is still to be chosen. */
  chosen: CampaignThemeOption | null;
  /** Tag on its drafts, once there are any. The title cannot change from then on. */
  tagId: string | null;
  drafting: CampaignDrafting;
  /** Drafts of this theme that still wait in the team's own review. */
  draftsToCheck: number;
}

export interface CampaignWeekOutlook {
  monday: string;
  /** Days of the week that can still get a post: YYYY-MM-DD, first and last. */
  from: string;
  to: string;
  /** Drafts to expect; both 0 when the week needs none. */
  min: number;
  max: number;
}

export interface CampaignMonth {
  /** YYYY-MM */
  month: string;
  weeks: CampaignWeekOutlook[];
  theme: CampaignThemeItem | null;
}

export interface CampaignThemesResponse {
  /** Today in the workspace time zone, YYYY-MM-DD. */
  today: string;
  aiReady: boolean;
  /** The client's own switch for AI images; off means that drafts wait for a picture. */
  aiImages: boolean;
  months: CampaignMonth[];
}

import type { TrendIdeaFormat, TrendKind, TrendOrigin, TrendRegion } from '../config/trends';

export interface TrendItem {
  id: string;
  origin: TrendOrigin;
  title: string;
  link: string;
  sourceName: string;
  excerpt: string | null;
  kind: TrendKind;
  region: TrendRegion;
  /** ISO time. */
  date: string;
  /** False when the source gave no date: `date` is then the day it was first read. */
  dateKnown: boolean;
  ageDays: number;
  isFading: boolean;
  /** E.g. "2.4x this account's usual likes and comments". */
  detail: string | null;
  /** Reads like news about death, disaster, crime, politics and so on: never given to the AI. */
  isSensitive: boolean;
  /** Why the AI thinks this Google search fits the client. */
  fitReason: string | null;
}

export interface TrendSourceItem {
  id: string;
  origin: TrendOrigin;
  name: string;
  /** ISO time of the last data that was read; null = never. */
  lastOkAt: string | null;
  failed: boolean;
  note: string | null;
}

export interface TrendIdea {
  id: string;
  itemId: string;
  itemTitle: string;
  itemLink: string;
  itemSource: string;
  itemKind: TrendKind;
  hook: string;
  format: TrendIdeaFormat;
  caption: string;
  why: string;
  /** Start of a post that is planned or published already and looks the same. */
  similarTo: string | null;
  /** Set once a draft was made from it. */
  isDrafted: boolean;
}

export interface TrendIdeas {
  ideas: TrendIdea[];
  leftOut: number;
  /** ISO time. */
  generatedAt: string;
}

export interface TrendOccasion {
  id: string;
  name: string;
  /** 'YYYY-MM-DD' */
  date: string;
  daysUntil: number;
}

export interface TrendsResponse {
  clientName: string;
  aiReady: boolean;
  /** Without the Google searches the AI has not picked for this client. */
  items: TrendItem[];
  /** Every Google search that was read, newest first. */
  searches: TrendItem[];
  /** Shown in place of the Google searches when they could not be read. */
  googleNote: string | null;
  occasions: TrendOccasion[];
  sources: TrendSourceItem[];
  ideas: TrendIdeas | null;
}

export interface TrendFeedItem {
  id: string;
  name: string;
  url: string;
  region: TrendRegion;
  lastOkAt: string | null;
  failed: boolean;
  note: string | null;
}

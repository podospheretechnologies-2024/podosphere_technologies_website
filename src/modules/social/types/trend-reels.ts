import type { TrendIdea } from './trend';

export interface TrendAccount {
  id: string;
  /** Without the "@". */
  handle: string;
  /** ISO time of the last good read; null = never. */
  readAt: string | null;
  /** Why it cannot be read, e.g. a personal account. */
  problem: string | null;
}

export interface TrendReel {
  id: string;
  accountId: string;
  handle: string;
  /** The start of its text, to recognise it by. */
  text: string | null;
  link: string;
  /** Address on Instagram's own servers; stops working after a while. */
  thumbnailUrl: string | null;
  /** ISO time. */
  date: string;
  ageDays: number;
  /** Null when Instagram gives none. */
  views: number | null;
  /** Null when the account hides them. */
  likes: number | null;
  comments: number;
  /** Against this account's usual; null when there is too little to compare with. */
  multiple: number | null;
  /** Clearly better than usual, and not by chance with a handful of likes. */
  isClear: boolean;
  /** "2.4x this account's usual likes and comments on reels and videos" */
  detail: string | null;
  isSensitive: boolean;
}

export interface TrendReelsResponse {
  /** Without a working Instagram channel nothing can be read. */
  canRead: boolean;
  aiReady: boolean;
  accounts: TrendAccount[];
  reels: TrendReel[];
}

/** "Make our own version". Without AI there is no idea and the team writes it. */
export interface OwnVersion {
  item: { id: string; title: string; link: string; sourceName: string; detail: string | null };
  idea: TrendIdea | null;
}

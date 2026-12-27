export interface SuggestedText {
  text: string;
  /** Why it helps, in one short line; empty when the AI gave no usable reason. */
  why: string;
}

/** Every part can be missing: what did not pass the checks is left out. */
export interface PostSuggestion {
  opening: SuggestedText | null;
  /** The whole caption, without hashtags. */
  caption: SuggestedText | null;
  /** Words people search with, and one sentence that has them in it. */
  keywords: { words: string[]; line: string; why: string } | null;
  hashtags: { tags: string[]; why: string } | null;
  firstComment: SuggestedText | null;
  /** One per picture of the post, in order; empty for a picture nobody described. */
  altTexts: string[];
}

export interface PostHelperState {
  /** The client has an AI key, so suggestions come at once. */
  instant: boolean;
  suggestion: PostSuggestion | null;
  madeAt: string | null;
  /** The saved text changed after the suggestions were made. */
  outdated: boolean;
  /** Somebody asked for this post; it comes first in the next work file. */
  asked: boolean;
}

export interface PostHelperOverview {
  instant: boolean;
  /** Upcoming posts of the client that are in the next work file. */
  waiting: number;
}

export interface PostHelperImport {
  stored: number;
  /** Why an answer was left out, one line each. */
  skipped: string[];
}

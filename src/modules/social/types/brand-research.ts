import type { BrandKitKey } from '../config/brand-kit';

export type ResearchConfidence = 'high' | 'medium' | 'low';

/** One suggested brand kit value. Nothing is saved until a person takes it over. */
export interface BrandSuggestion {
  field: BrandKitKey;
  /** Empty when nothing was found. */
  value: string;
  confidence: ResearchConfidence;
  /** "website: /pricing", "recent posts", "saved in the app" or "suggestion". */
  source: string;
  /** Something a person has to check first, e.g. a number that is not on the website. */
  warning: string | null;
}

export interface AudienceSegment {
  name: string;
  who: string;
  pain: string;
  message: string;
}

export interface BrandResearch {
  clientName: string;
  /** Paths of the website pages that were read, home page first. */
  pagesRead: string[];
  /** What could not be read, in words for the screen. */
  notes: string[];
  /** One per brand kit field, in display order. */
  suggestions: BrandSuggestion[];
  /** Choices for the main objective, best first. */
  objectives: string[];
  segments: AudienceSegment[];
}

/** What the research box starts with. */
export interface BrandResearchStart {
  clientName: string;
  website: string | null;
}

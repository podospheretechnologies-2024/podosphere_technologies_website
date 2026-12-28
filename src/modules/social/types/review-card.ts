import type { CaptionLanguage } from '../config/product-post';
import type { ReviewSource } from '../config/review-card';
import type { SavedProductDraft } from './product-post';

/** A review that was saved as drafts, with the proof that the customer agreed. */
export interface ReviewCardItem {
  id: string;
  /** Null: words from a private message, and this person may not make drafts. */
  text: string | null;
  /** Empty when it is not known. */
  firstName: string;
  source: ReviewSource;
  rating: number | null;
  consentAt: string;
  /** Name of the user who ticked it; null when that user is gone. */
  consentBy: string | null;
  /** Only told to people who can make drafts. */
  consentNote: string | null;
  drafts: number;
  createdAt: string;
}

export interface ReviewCardsResponse {
  cards: ReviewCardItem[];
  reviewUrl: string | null;
  /** Caption language of the client's brand kit. */
  language: CaptionLanguage;
  /** The brand kit has a logo and a main colour. */
  brandReady: boolean;
  /** What a person should know before printing the card with the QR code. */
  qrWarnings: string[];
}

export interface ReviewCardPictures {
  /** Pictures of this card that are still in the media library. */
  total: number;
  /** Of those, the ones that no post uses, published or not. */
  unused: number;
}

/** A comment or message from the inbox that was labelled as praise. */
export interface PraiseItem {
  id: string;
  text: string;
  /** A first name to start with, or empty when the name of the account does not tell one. */
  firstName: string;
  source: ReviewSource;
  isPrivate: boolean;
  date: string;
}

export interface SaveReviewCardResult {
  cardId: string;
  drafts: SavedProductDraft[];
  /** What a person should look at in the drafts. */
  warnings: string[];
}

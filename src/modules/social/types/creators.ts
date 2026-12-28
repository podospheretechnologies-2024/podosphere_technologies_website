import type {
  CreatorDeal,
  CreatorStage,
  DeliverableKind,
  DeliverableStatus,
  Disclosure,
} from '../config/creators';
import type { SalesSum } from './post-sales';

/** What "Add existing creator" may show: nothing about contacts or other clients. */
export interface CreatorSearchHit {
  id: string;
  name: string;
  instagram: string | null;
  youtube: string | null;
  otherHandle: string | null;
}

export interface CreatorContact {
  phone: string | null;
  email: string | null;
  notes: string | null;
}

export interface CreatorPerson extends CreatorSearchHit {
  /** Sent back with a change, so that nobody overwrites what they never saw. */
  updatedAt: string;
  city: string | null;
  /** Null for people who may not draft, or do not see every client the creator works with. */
  contact: CreatorContact | null;
  /** The creator also works with another client of the agency. */
  worksElsewhere: boolean;
  /** Other clients of the agency this creator works with. Null for people who do not see them all. */
  otherClients: number | null;
}

export interface CreatorReuse {
  allowed: boolean;
  /** What the client may do with the file. */
  scope: string | null;
  /** How the creator said yes. */
  proof: string | null;
  /** Last day it counts, YYYY-MM-DD. Null = no end was agreed. */
  until: string | null;
  recordedBy: string | null;
  recordedAt: string | null;
}

export interface CreatorDeliverable {
  id: string;
  updatedAt: string;
  kind: DeliverableKind;
  /** YYYY-MM-DD */
  dueDate: string | null;
  status: DeliverableStatus;
  postUrl: string | null;
  postedAt: string | null;
  disclosure: Disclosure;
  /** The file the creator sent; `gone` when it was deleted from the library. */
  file: { id: string; name: string; url: string | null; gone: boolean } | null;
  reuse: CreatorReuse;
  /** There is a file, and the creator still allows the client to use it. */
  canDraft: boolean;
}

export type WaitingKind =
  'product_not_sent' | 'nothing_received' | 'past_due' | 'not_posted' | 'label_missing';

export interface WaitingItem {
  kind: WaitingKind;
  /** Since how long, in days; null when that is not known. */
  days: number | null;
  /** Of how many deliverables this is true. */
  count: number;
}

export interface CreatorSales {
  /** Paid with the creator's coupon code. */
  sure: SalesSum;
  /** The last visit before the order came from the creator's link. */
  likely: SalesSum;
  /** `sure` and `likely` together. */
  total: SalesSum;
  /** Came from the link first but bought on a later visit. Not in `total`. */
  earlier: SalesSum;
}

export interface CreatorEstimate {
  cost: number;
  /** Tracked sales per 1 of cost; null when there is no cost to compare with. */
  salesPerUnit: number | null;
}

/** One collaboration of the selected client. */
export interface CreatorCollab {
  id: string;
  updatedAt: string;
  title: string;
  stage: CreatorStage;
  stageChangedAt: string;
  dealType: CreatorDeal;
  /** Fee, commission, value of the product and note: null for people who may only look. */
  feeAmount: number | null;
  commissionPercent: number | null;
  productValue: number | null;
  agreedNote: string | null;
  creator: CreatorPerson;
  deliverables: CreatorDeliverable[];
  codes: { id: string; code: string; startsOn: string }[];
  link: { shortUrl: string; targetUrl: string; clicks: number } | null;
  sales: CreatorSales;
  /** Null for people who may only look. */
  estimate: CreatorEstimate | null;
  waiting: WaitingItem[];
}

export interface CreatorsPanel {
  clientName: string;
  store: { connected: boolean; url: string | null; currency: string };
  /** Until when the newest orders of the store were read; null before the first time. */
  ordersReadAt: string | null;
  /** Older orders still have to be read (again), so the numbers may not be complete. */
  ordersUnreadSince: string | null;
  collabs: CreatorCollab[];
  canEdit: boolean;
  canApprove: boolean;
  /** Owner or admin: may remove a creator from every client of the agency. */
  isAdmin: boolean;
}

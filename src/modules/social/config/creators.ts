/** Words and limits of the Creator desk (Growth desk > Creators). */

export const CREATOR_STAGES = [
  { id: 'to_contact', label: 'To contact' },
  { id: 'contacted', label: 'Contacted' },
  { id: 'agreed', label: 'Agreed' },
  { id: 'product_sent', label: 'Product sent' },
  { id: 'content_received', label: 'Content received' },
  { id: 'posted', label: 'Posted' },
  { id: 'closed', label: 'Closed' },
] as const;
export type CreatorStage = (typeof CREATOR_STAGES)[number]['id'];

export const CREATOR_DEALS = [
  { id: 'paid', label: 'Paid' },
  { id: 'gifted', label: 'Gifted' },
  { id: 'affiliate', label: 'Affiliate' },
] as const;
export type CreatorDeal = (typeof CREATOR_DEALS)[number]['id'];

export const DELIVERABLE_KINDS = [
  { id: 'reel', label: 'Reel' },
  { id: 'post', label: 'Post' },
  { id: 'story', label: 'Story' },
  { id: 'video', label: 'Video' },
  { id: 'other', label: 'Other' },
] as const;
export type DeliverableKind = (typeof DELIVERABLE_KINDS)[number]['id'];

export const DELIVERABLE_STATUSES = [
  { id: 'due', label: 'Due' },
  { id: 'received', label: 'Received' },
  { id: 'posted', label: 'Posted' },
] as const;
export type DeliverableStatus = (typeof DELIVERABLE_STATUSES)[number]['id'];

/** Is the ad label on the post? Ticked by a person who looked at it. */
export const DISCLOSURES = [
  { id: 'not_checked', label: 'Not checked' },
  { id: 'seen', label: 'Label seen' },
  { id: 'missing', label: 'Label missing' },
] as const;
export type Disclosure = (typeof DISCLOSURES)[number]['id'];

/** How an order was matched to a creator, the surest first. */
export type CreatorMatch = 'code' | 'last_click' | 'first_click';

/** Days after which something is on the "Waiting" card. */
export const WAITING_DAYS = { agreed: 7, productSent: 10, received: 5 } as const;

const labelIn = (list: readonly { id: string; label: string }[], id: string) =>
  list.find((item) => item.id === id)?.label ?? id;
export const stageLabel = (id: string) => labelIn(CREATOR_STAGES, id);
export const dealLabel = (id: string) => labelIn(CREATOR_DEALS, id);
export const kindLabel = (id: string) => labelIn(DELIVERABLE_KINDS, id);

export const ADD_UP_NOTE = "Orders here can also be in Sales from posts. Don't add the two.";
export const ESTIMATE_NOTE =
  'Estimate from what you typed. Order totals include shipping and tax and change with returns. Nothing is paid from here.';
export const RATIO_NOTE = 'Product cost and margin are not included.';
/** Instead of phone, email and notes, for people who do not see every client the creator works with. */
export const CONTACT_ELSEWHERE = 'Contact is with the team of another client.';
export const DISCLOSURE_NOTE =
  "Paid, gifted or commission posts in India need a clear label, such as #ad or Instagram's Paid partnership. Check the post and tick what you saw.";

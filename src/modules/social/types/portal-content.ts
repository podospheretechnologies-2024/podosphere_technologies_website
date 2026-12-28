import type { OptionLine } from '../config/channel-options';
import type { MediaFormat } from '../config/media';
import type { ClientNote } from '../lib/client-notes';
import type { MediaKind } from './media';
import type { PostChanges } from './post-changes';

/**
 * What a post is for the client. `approved` is their own yes; without it a scheduled post is
 * `planned`. A failed post is `delayed`, or `checking` when it may be live all the same: the reason
 * is only told to the team.
 */
export type PortalPostState =
  'needs_you' | 'changes_asked' | 'approved' | 'planned' | 'delayed' | 'checking' | 'published';

export interface PortalPostMedia {
  url: string;
  type: MediaKind;
  format: MediaFormat;
  alt: string | null;
}

export interface PortalPostContent {
  text: string;
  media: PortalPostMedia[];
}

export interface PortalPostChannel extends PortalPostContent {
  name: string;
  username: string | null;
  /** Provider identifier, e.g. `instagram`. */
  provider: string;
  picture: string | null;
  permalink?: string;
  /** Follow-up posts and the first comment, in the order they go out. */
  comments: PortalPostContent[];
  /** What the team filled in for this channel only, e.g. the title of a video. */
  details?: OptionLine[];
}

export interface PortalPostItem extends PortalPostContent {
  /** One entry of the calendar: a post on every channel that is in the same state. */
  id: string;
  /** Null for posts that were not made in this app: nothing can be decided on them. */
  group: string | null;
  date: string;
  state: PortalPostState;
  channels: PortalPostChannel[];
  /** Notes the client left. */
  notes: ClientNote[];
  /** What the client asked to change. */
  reason?: string;
  decidedAt?: string;
  /** The team is changing it: there is no text or media until they send the new version. */
  working?: true;
  /** On a post that needs the client: what they are looking at. It goes back with their yes. */
  version?: string;
  /** On a post that needs the client again: what is different from the version they had. */
  changes?: PostChanges;
}

export interface PortalContentDto {
  /** YYYY-MM */
  month: string;
  /** When this was read, so the page and the server agree on what is past. */
  now: string;
  /** YYYY-MM-DD in `timeZone`. */
  today: string;
  timeZone: string;
  /** Every day the month grid shows, also the days of the months next to it. */
  items: PortalPostItem[];
  /** Everything waiting for the client, whatever its date. */
  needsYou: PortalPostItem[];
}

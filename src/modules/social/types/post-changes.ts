import type { OptionLine } from '../config/channel-options';
import type { MediaFormat } from '../config/media';
import type { PortalPostMedia } from './portal-content';

/** A file in one of the two versions, with what happened to it. */
export interface ChangedMedia extends PortalPostMedia {
  /** `new` and `moved` in the version now, `gone` in the version before. */
  mark?: 'new' | 'moved' | 'gone';
}

export interface BeforeNow<T> {
  before: T;
  now: T;
}

/** What is different on one channel, or on several where the same thing changed. */
export interface PostChannelChange {
  /** "Instagram, Facebook" */
  channels: string;
  text?: BeforeNow<string>;
  /** The same file as a story instead of in the feed, for example. */
  format?: BeforeNow<MediaFormat>;
  /** Slides, in order. */
  media?: BeforeNow<ChangedMedia[]>;
  /** The channel's extra fields, e.g. the title of a YouTube video. */
  details?: BeforeNow<OptionLine[]>;
  /** First comment and follow-up posts. */
  comments?: BeforeNow<string[]>;
}

/** A new version of a post next to the version the client had before. */
export interface PostChanges {
  /** What the client asked for, when they sent that version back. */
  asked: { text: string; at: string; slide?: number } | null;
  date?: BeforeNow<string>;
  channels: PostChannelChange[];
  /** Channels that are only in one of the two versions. */
  added: string[];
  removed: string[];
}

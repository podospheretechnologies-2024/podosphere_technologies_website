import type { ChannelOptions } from '../config/channel-options';
import type { PostSaveType, RecurrenceRule } from '../config/posts';
import type { ClientNote } from '../lib/client-notes';
import type { MediaFormat, MediaKind } from './media';
import type { TagItem } from './settings';

export interface PostRecurrence {
  rule: RecurrenceRule;
  until: string | null;
  maxRuns: number | null;
  evergreen: boolean;
  runCount: number;
}

export type PostState = 'draft' | 'queue' | 'published' | 'error';

/** Multi-step approval; null/undefined when the post is not in review. */
export type ApprovalStep = 'INTERNAL' | 'CLIENT' | 'APPROVED' | 'REJECTED';

export interface PostMedia {
  id: string;
  url: string;
  type: MediaKind;
  /** How this post shows the file; the library format is only the first suggestion. */
  format?: MediaFormat;
  alt: string | null;
  /**
   * The alt text was settled when this post was saved. Left out on posts from before that was
   * possible: they carry the automatic one of the library, which nobody saw for Instagram.
   */
  ownAlt?: boolean;
  /** What the checks before scheduling need. Left out on posts saved before they were kept. */
  mimeType?: string | null;
  width?: number | null;
  height?: number | null;
  fileSize?: number;
}

export interface PostChannel {
  id: string;
  name: string;
  picture: string | null;
  providerIdentifier: string;
  providerName: string;
}

export interface PostListItem {
  id: string;
  group: string;
  state: PostState;
  approvalStep: ApprovalStep | null;
  /** The client approves posts before they go out; off, the agency's own yes schedules them. */
  clientApproval: boolean;
  customerId: string | null;
  publishDate: string;
  content: string;
  /** What the missing picture or video should show, written by the weekly plan. Never published. */
  mediaBrief: string | null;
  media: PostMedia[];
  commentsCount: number;
  releaseUrl: string | null;
  error: string | null;
  channel: PostChannel;
  tags: TagItem[];
  /** Notes the client left in the portal, for every channel of the post. */
  clientNotes: ClientNote[];
}

export interface PostListPage {
  page: number;
  pages: number;
  total: number;
  results: PostListItem[];
}

/** What happened, or would happen, to one post of "Send to client" for several posts. */
export interface SendManyResult {
  group: string;
  name: string;
  ok: boolean;
  /** Why it cannot go. */
  error?: string;
}

export interface SendManyResponse {
  clientName: string;
  /** The client's WhatsApp approval alert: one message goes now, or later, or null when it is off. */
  whatsapp: 'now' | 'later' | null;
  results: SendManyResult[];
}

export interface PostThreadItem {
  content: string;
  media: PostMedia[];
  delay: number;
}

export interface PostGroup {
  group: string;
  state: PostState;
  approvalStep: ApprovalStep | null;
  /** Scheduled with the client's yes, or before they approved posts: only a new version is asked. */
  agreed: boolean;
  publishDate: string;
  tags: TagItem[];
  recurrence: PostRecurrence | null;
  clientNotes: ClientNote[];
  posts: {
    channel: PostChannel;
    firstComment: string | null;
    values: PostThreadItem[];
    options?: ChannelOptions;
  }[];
}

/** Request body for creating or updating a post group. */
export interface SavePostInput {
  type: PostSaveType;
  date: string;
  tagIds: string[];
  /** null clears an existing recurrence; omit is treated as null from the composer. */
  recurrence?: {
    rule: RecurrenceRule;
    until?: string | null;
    maxRuns?: number | null;
    evergreen?: boolean;
  } | null;
  posts: {
    integrationId: string;
    firstComment?: string;
    /** null clears them; left out, an edited post keeps the ones it has. */
    options?: ChannelOptions | null;
    values: {
      content: string;
      mediaIds: string[];
      /** Chosen format by media id; left out, the format in the library is used. */
      mediaFormats?: Record<string, MediaFormat>;
      /** Alt text by media id; left out, the post keeps the one it has or takes the library's. */
      mediaAlts?: Record<string, string>;
      delay: number;
    }[];
  }[];
}

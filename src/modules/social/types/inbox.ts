import type {
  InboxAutoReplyWith,
  InboxAutoSource,
  InboxAutoTrigger,
  InboxAutoWhen,
  InboxKind,
  InboxMediaType,
  InboxPlatform,
  InboxStatus,
} from '../config/inbox';
import type { WebsiteVisitorInfo } from './website-chat';

/** One chat in the list. All dates are ISO strings. */
export interface InboxThreadItem {
  id: string;
  platform: string;
  /** What the person wrote last: a public comment or a direct message. */
  kind: InboxKind | null;
  clientId: string | null;
  clientName: string | null;
  contactName: string | null;
  lastPreview: string | null;
  lastMessageAt: string;
  lastDirection: string | null;
  status: InboxStatus;
  unread: boolean;
  labels: string[];
  /** Set while auto replies stay quiet in this chat because a person took over. */
  autoPausedAt: string | null;
  assigneeId: string | null;
  assigneeName: string | null;
  slaDueAt: string | null;
  firstResponseAt: string | null;
  slaBreachedAt: string | null;
  /** The comment is hidden on Facebook or Instagram. */
  hiddenAt: string | null;
  /** The comment was deleted on Facebook or Instagram (not the same as status "closed"). */
  closedAt: string | null;
  aiLabel: string | null;
  aiPriority: string | null;
  aiSentiment: string | null;
  aiDraft: string | null;
  aiTriagedAt: string | null;
  overdue: boolean;
  /** The part of an older message that matched the search; null when the row itself shows why. */
  foundText: string | null;
}

/** A picture, video or file in a chat. */
export interface InboxMediaItem {
  type: InboxMediaType;
  /** Our own copy when the team sent it; Meta's address, which stops working later, otherwise. */
  url: string;
  name: string | null;
}

export interface InboxMessageItem {
  id: string;
  direction: string;
  /** The text without the pictures and files, so it can be empty. */
  body: string;
  media: InboxMediaItem[];
  /** Null on messages stored before this was recorded. */
  kind: InboxKind | null;
  /** 'team' | 'auto' | 'client'; null on older messages and on what the person wrote. */
  sentBy: string | null;
  senderName: string | null;
  hiddenAt: string | null;
  createdAt: string;
}

/** Only the team sees notes. They are never sent and never shown in the client portal. */
export interface InboxNoteItem {
  id: string;
  body: string;
  authorName: string | null;
  createdAt: string;
}

export interface InboxThreadDetail extends InboxThreadItem {
  messages: InboxMessageItem[];
  notes: InboxNoteItem[];
  /** How a reply can go out now. "comment" = public, "dm" = direct message. */
  canReplyAs: InboxKind[];
  /** Why a direct message is not possible now, or null. */
  dmBlockedReason: string | null;
  /** Why no photo, video or PDF can go with a direct message now, or null. */
  filesBlockedReason: string | null;
  /** When the 24-hour reply window ends, if it is open. */
  dmWindowEndsAt: string | null;
  /** Who is writing, on a website chat; null on every other platform. */
  website: WebsiteVisitorInfo | null;
}

/** A file that is stored and ready to go out with the next reply in this chat. */
export interface InboxUploadedFile {
  /** Proves which file and which chat; the reply names the file by it. */
  token: string;
  file: InboxMediaItem;
  /** Something the sender should know, such as a moving GIF that will stand still. */
  note: string | null;
}

export interface InboxReplyResult extends InboxThreadItem {
  /** The last of `messages`. */
  message: InboxMessageItem;
  /** Everything that went out: every file is a message of its own, the text comes last. */
  messages: InboxMessageItem[];
  /** What did not go out, when Meta refused a part on the way. Nothing in it was sent. */
  unsent: { files: string[]; text: string; reason: string } | null;
}

export interface InboxSummary {
  open: number;
  unread: number;
  waiting: number;
  mine: number;
  /** Labels already used, for suggestions and the filter. */
  labels: string[];
}

export interface InboxAutoRuleItem {
  id: string;
  name: string;
  active: boolean;
  source: InboxAutoSource;
  /** Null = both Instagram and Facebook. */
  platform: InboxPlatform | null;
  /** Only for comments under this post (its id on Instagram or Facebook). Null = every post. */
  postExternalId: string | null;
  trigger: InboxAutoTrigger;
  keywords: string[];
  when: InboxAutoWhen;
  replyWith: InboxAutoReplyWith;
  /** Public answer under a comment. */
  commentText: string | null;
  /** Direct message: the answer to a DM, or the private message after a comment. */
  dmText: string | null;
  /** Extra facts and rules for the AI. */
  aiNotes: string | null;
  /** After this reply a person takes over the chat. */
  handOver: boolean;
  priority: number;
}

/** A published post that a rule can be limited to. */
export interface InboxAutoPost {
  /** The post's id on Instagram or Facebook. */
  externalId: string;
  platform: InboxPlatform;
  publishedAt: string;
  /** The first words of the caption. */
  text: string;
  thumbnailUrl: string | null;
}

export type SaveInboxAutoRuleInput = Omit<InboxAutoRuleItem, 'id'>;

export interface InboxAutoSettings {
  enabled: boolean;
  enabledAt: string | null;
  hoursStart: string;
  hoursEnd: string;
  hoursTimezone: string;
  /** 0 = Sunday … 6 = Saturday. */
  hoursDays: number[];
  handoverKeywords: string[];
  handoverMessage: string;
  /** Added under the first automatic direct message of a chat. Empty = nothing. */
  signature: string;
  /** Who gets chats that need a person. */
  assigneeId: string | null;
}

export type SaveInboxAutoSettingsInput = Omit<InboxAutoSettings, 'enabledAt'>;

export interface InboxAutoLogItem {
  id: string;
  threadId: string;
  contactName: string | null;
  platform: string;
  ruleName: string | null;
  /** 'comment' | 'dm' */
  action: string;
  /** 'pending' | 'sent' | 'failed' | 'draft' | 'handover' */
  status: string;
  body: string;
  error: string | null;
  createdAt: string;
}

export interface InboxAutoOverview {
  clientId: string;
  clientName: string;
  /** Instagram and Facebook accounts of this client that would answer. */
  channels: { id: string; platform: string; name: string; needsReconnect: boolean }[];
  canEdit: boolean;
  settings: InboxAutoSettings;
  rules: InboxAutoRuleItem[];
  /** The latest posts, and older ones that a rule is limited to. */
  posts: InboxAutoPost[];
  recent: InboxAutoLogItem[];
}

export interface InboxAutoTestInput {
  text: string;
  kind: InboxKind;
  platform: InboxPlatform;
  firstMessage: boolean;
  /** The post a comment stands under. Null = a post without its own rule. */
  postExternalId: string | null;
}

/** What would happen. Nothing is sent. */
export interface InboxAutoTestResult {
  outcome: 'reply' | 'draft' | 'handover' | 'none';
  ruleName: string | null;
  commentText: string | null;
  dmText: string | null;
  explanation: string;
}

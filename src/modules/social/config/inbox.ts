/** Shared by the inbox server code and its screens. */

export const INBOX_PLATFORMS = ['instagram', 'facebook'] as const;
export type InboxPlatform = (typeof INBOX_PLATFORMS)[number];

/** What the chat list can be filtered by. Auto reply rules keep INBOX_PLATFORMS. */
export const INBOX_FILTER_PLATFORMS = [...INBOX_PLATFORMS, 'website'] as const;
export type InboxFilterPlatform = (typeof INBOX_FILTER_PLATFORMS)[number];

export const INBOX_KINDS = ['comment', 'dm'] as const;
export type InboxKind = (typeof INBOX_KINDS)[number];

export const INBOX_STATUSES = ['open', 'closed'] as const;
export type InboxStatus = (typeof INBOX_STATUSES)[number];

export const INBOX_VIEWS = ['open', 'unread', 'waiting', 'mine', 'closed'] as const;
export type InboxView = (typeof INBOX_VIEWS)[number];

export const INBOX_LABEL_MAX = 40;
export const INBOX_LABELS_PER_THREAD = 10;
export const INBOX_NOTE_MAX = 4000;

/** Meta: free replies to a direct message are allowed for 24 hours after the person's last one. */
export const META_DM_WINDOW_MS = 24 * 60 * 60 * 1000;
/** Meta: one private message per comment, within 7 days of the comment. */
export const META_PRIVATE_REPLY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
/** Meta's text limits: 1,000 bytes on Instagram, 2,000 characters on Messenger. */
export const INBOX_AUTO_DM_MAX = 900;
export const INBOX_AUTO_COMMENT_MAX = 300;

export const INBOX_AUTO_SOURCES = ['comment', 'dm', 'both'] as const;
export type InboxAutoSource = (typeof INBOX_AUTO_SOURCES)[number];

/** Checked in this order: a keyword always wins over the greeting and the catch-all. */
export const INBOX_AUTO_TRIGGERS = ['keyword', 'first_message', 'any'] as const;
export type InboxAutoTrigger = (typeof INBOX_AUTO_TRIGGERS)[number];

export const INBOX_AUTO_WHEN = ['always', 'open_hours', 'closed_hours'] as const;
export type InboxAutoWhen = (typeof INBOX_AUTO_WHEN)[number];

export const INBOX_AUTO_REPLY_WITH = ['text', 'ai_draft', 'ai_send'] as const;
export type InboxAutoReplyWith = (typeof INBOX_AUTO_REPLY_WITH)[number];

export const INBOX_AUTO_KEYWORDS_MAX = 30;
export const INBOX_AUTO_KEYWORD_LENGTH_MAX = 60;
export const INBOX_AUTO_RULES_MAX = 50;

export const INBOX_AUTO_SENDER_NAME = 'Auto reply';

export const INBOX_AUTO_DEFAULTS = {
  hoursStart: '10:00',
  hoursEnd: '19:00',
  hoursTimezone: 'Asia/Kolkata',
  hoursDays: [1, 2, 3, 4, 5, 6],
  handoverKeywords: ['team', 'human', 'agent', 'call me'],
  handoverMessage: 'Sure. Someone from our team will reply to you here.',
  signature: 'This is an automatic reply. Type "team" to talk to a person.',
} as const;

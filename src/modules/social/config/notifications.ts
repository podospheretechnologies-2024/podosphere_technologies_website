/** Typed in-app / email notifications (SOCIAL_PENDING F12 + B2). */
export const SOCIAL_NOTIFICATION_TYPES = [
  'approval_needed',
  'post_failed',
  'token_expired',
  'sla_breached',
  'budget_80',
  'new_lead',
  /** Only shown to the person who got the chat or lead. */
  'chat_assigned',
  /** A WhatsApp call that nobody took. */
  'missed_call',
  /** Mentions, reviews, live comments and ad notices from Meta's webhooks. */
  'meta_event',
  'plan_ready',
  'sheet_drafts',
  'client_decided',
  /** Only shown to staff who may open that client's chat. */
  'client_message',
  'client_note',
  /** Only shown to staff who may handle that client's requests. */
  'client_request',
  /** Never holds what the visitor wrote: a notification outlives a deleted chat. */
  'website_chat',
  /** Legacy / uncategorised alerts from the hourly rules runner. */
  'alert',
] as const;

export type SocialNotificationType = (typeof SOCIAL_NOTIFICATION_TYPES)[number];

export const NOTIFICATION_TYPE_LABELS: Record<SocialNotificationType, string> = {
  approval_needed: 'Approval needed',
  // Also sent when the post itself is live or may be.
  post_failed: 'Publishing problem',
  token_expired: 'Token expired',
  sla_breached: 'Reply is late',
  budget_80: 'Budget at 80%',
  new_lead: 'New lead',
  chat_assigned: 'Given to you',
  missed_call: 'Missed call',
  meta_event: 'Notice from Meta',
  plan_ready: 'Weekly plan ready',
  sheet_drafts: 'Drafts from content sheet',
  client_decided: 'Client decision',
  client_message: 'Client message',
  client_note: 'Client note',
  client_request: 'Client request',
  website_chat: 'Website chat',
  alert: 'Alert',
};

/** Opens `link` for one client. Also says which client the notification is about. */
export function clientLink(link: string, customerId: string): string {
  return `${link}${link.includes('?') ? '&' : '?'}client=${customerId}`;
}

/** Opens one post in the calendar. */
export function postLink(group: string): string {
  return `/dashboard/social/calendar?post=${group}`;
}

/** Opens a client's documents in the calendar, together with `clientLink`. */
export const DOCUMENTS_LINK = '/dashboard/social/calendar?documents=open';

/** Opens the client's chat. Also says which client a `client_message` notification is about. */
export function clientChatLink(customerId: string): string {
  return `/dashboard/social/client-chat?chat=${customerId}`;
}

/** Opens the client's requests. Also says which client a `client_request` notification is about. */
export function clientRequestsLink(customerId: string): string {
  return `/dashboard/social/clients?requests=${customerId}`;
}

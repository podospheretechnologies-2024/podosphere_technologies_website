import type { SavedInfo } from './ads';
import type { WhatsAppCallItem } from './whatsapp-calls';

export interface WhatsAppNumber {
  id: string;
  displayPhoneNumber: string;
  verifiedName: string;
  /** CONNECTED, PENDING, FLAGGED, … */
  status: string;
  /** GREEN, YELLOW, RED or UNKNOWN. */
  qualityRating: string;
  /** e.g. TIER_250, TIER_1K. Absent until Meta assigns one. */
  messagingLimitTier: string | null;
}

export interface WhatsAppTemplate {
  id: string;
  name: string;
  language: string;
  /** APPROVED, PENDING, REJECTED, PAUSED, … */
  status: string;
  category: string;
  /** Body text with {{1}} / {{name}} placeholders. */
  body: string;
  /** Placeholders in the body, in order. Empty when the template has none. */
  variables: string[];
  /** POSITIONAL ({{1}}) or NAMED ({{first_name}}). */
  parameterFormat: 'POSITIONAL' | 'NAMED';
  /** DOCUMENT / IMAGE / VIDEO when the header is media; null for text or no header. */
  headerFormat: 'TEXT' | 'DOCUMENT' | 'IMAGE' | 'VIDEO' | 'LOCATION' | null;
  /** How many dynamic suffixes the URL buttons need (template URL ends with {{1}}). */
  buttonUrlParamCount: number;
  /** Set when the template needs a header or button values we can't fill in yet. */
  unsupportedReason: string | null;
}

export interface WhatsAppOverview {
  configured: boolean;
  number: WhatsAppNumber | null;
  templates: WhatsAppTemplate[];
  /** False when WHATSAPP_WABA_ID is missing, so templates can't be listed. */
  templatesAvailable: boolean;
  /** How old the number and the templates are; null when nothing is connected. */
  saved: SavedInfo | null;
  /** The number whose chats PodoCRM brings to this client's inbox, if any. */
  crmNumber: Pick<WhatsAppNumber, 'displayPhoneNumber' | 'verifiedName'> | null;
}

export type SendWhatsAppInput =
  | { type: 'text'; to: string; text: string }
  | {
      type: 'template';
      to: string;
      templateName: string;
      language: string;
      /** Values for the body placeholders, in the template's order. */
      variables: string[];
      /** Public HTTPS URL for a DOCUMENT header (PDF reports). */
      headerDocumentUrl?: string;
      headerDocumentFilename?: string;
      /** Dynamic suffixes for URL buttons, in button order (template URL ends with {{1}}). */
      buttonUrlParams?: string[];
    };

export interface SendWhatsAppResult {
  messageId: string;
  /** The recipient's WhatsApp id as Meta resolved it. */
  waId: string | null;
}

export interface WhatsAppConversationItem {
  id: string;
  waId: string;
  contactName: string | null;
  lastMessageAt: string;
  lastInboundAt: string | null;
  lastPreview: string | null;
  unreadCount: number;
  /** True when free-form text can still be sent (customer messaged within 24h). */
  withinWindow: boolean;
  /** Headline of the click-to-WhatsApp ad that started the chat, when there was one. */
  adHeadline: string | null;
  /** The chat comes from PodoCRM, and replies go out through it. */
  viaCrm: boolean;
  /** Whose number the person wrote to; null for a number without a client. */
  clientId: string | null;
  clientName: string | null;
  /** The team member who handles the chat. */
  assigneeId: string | null;
  assigneeName: string | null;
}

export interface WhatsAppChatMessage {
  id: string;
  wamid: string | null;
  direction: 'inbound' | 'outbound';
  type: string;
  body: string;
  status: string | null;
  /** customer | podosocial | podocrm | unknown */
  source: 'customer' | 'podosocial' | 'podocrm' | 'unknown' | null;
  /** Outbound display name, e.g. "Sushant (PodoCRM)" */
  senderLabel: string | null;
  timestamp: string;
}

export interface WhatsAppConversationDetail {
  conversation: WhatsAppConversationItem;
  messages: WhatsAppChatMessage[];
  /** Oldest first; left out where calls are not shown. */
  calls?: WhatsAppCallItem[];
  /** The number that a reply goes out from, when it is known. */
  replyNumber?: string | null;
  /** The team may call this person from here. */
  canCall?: boolean;
}

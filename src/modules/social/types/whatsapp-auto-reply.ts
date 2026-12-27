import type {
  WhatsAppAutoReplyMatchType,
  WhatsAppAutoReplyReplyType,
} from '../config/whatsapp-auto-reply';

export interface WhatsAppAutoReplyItem {
  id: string;
  /** Null = an older rule without a client. It never answers on a client's number. */
  clientId: string | null;
  clientName: string | null;
  name: string;
  matchType: WhatsAppAutoReplyMatchType;
  pattern: string;
  caseSensitive: boolean;
  replyType: WhatsAppAutoReplyReplyType;
  replyText: string | null;
  templateName: string | null;
  templateLanguage: string | null;
  templateVariables: string[];
  businessHoursEnabled: boolean;
  businessHoursStart: string | null;
  businessHoursEnd: string | null;
  businessHoursTimezone: string | null;
  businessHoursDays: number[];
  priority: number;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export type SaveWhatsAppAutoReplyInput = Omit<
  WhatsAppAutoReplyItem,
  'id' | 'clientId' | 'clientName' | 'createdAt' | 'updatedAt'
>;

/** The on/off switch for one client's keyword rules. */
export interface WhatsAppAutoReplySwitch {
  clientId: string;
  clientName: string;
  enabled: boolean;
}

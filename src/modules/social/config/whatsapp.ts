/** WhatsApp Cloud API limit for a text message body. */
export const WHATSAPP_TEXT_MAX_LENGTH = 4096;

/** Recipient in international format without "+", e.g. 919876543210. */
export const WHATSAPP_PHONE_PATTERN = /^\d{8,15}$/;

export const WHATSAPP_MESSAGE_TYPES = [
  { value: 'template', label: 'Template' },
  { value: 'text', label: 'Text' },
] as const;

export type WhatsAppMessageType = (typeof WHATSAPP_MESSAGE_TYPES)[number]['value'];

/**
 * Since usernames, Meta can leave the phone number out and send only its own id for the person,
 * such as "IN.13491208655302741918". Such a chat is saved under that id.
 */
export function isWhatsAppUserId(contactId: string): boolean {
  return /^[A-Z]{2}\./.test(contactId);
}

/** Contact line of a chat. */
export function whatsAppNumberLabel(contactId: string): string {
  return isWhatsAppUserId(contactId) ? 'Number hidden by WhatsApp' : `+${contactId}`;
}

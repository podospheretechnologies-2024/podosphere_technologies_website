import type { SendWhatsAppInput } from '../../types/whatsapp';

/** Text stored in the chat for a message we sent. */
export function outboundPreview(input: SendWhatsAppInput): string {
  if (input.type === 'text') return input.text;
  return `Template: ${input.templateName}${
    input.variables.length ? ` (${input.variables.join(', ')})` : ''
  }`;
}

/** Sender shown on a message we sent, e.g. "Auto-reply (PodoSocial)". */
export function outboundSenderLabel(senderName?: string | null): string {
  return senderName ? `${senderName} (PodoSocial)` : 'PodoSocial';
}

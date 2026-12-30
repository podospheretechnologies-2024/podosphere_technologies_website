import { z } from 'zod';
import { WHATSAPP_TEXT_MAX_LENGTH } from '../../config/whatsapp';

/** Whose leads go to PodoCRM: a client's id, or `all`. */
export const podoCrmLeadScopeSchema = z.object({
  leadScope: z.string().trim().min(1).max(191),
});

/** Whose inbox shows the chats of the linked number: a client's id, or null for nobody. */
export const podoCrmChatClientSchema = z.object({
  chatClientId: z.string().trim().min(1).max(191).nullable(),
});

export const crmReplySchema = z.object({
  text: z.string().trim().min(1, 'Write a message').max(WHATSAPP_TEXT_MAX_LENGTH),
});

export const podoCrmWhatsAppLinkSchema = z.object({
  code: z
    .string()
    .trim()
    .min(8)
    .max(64)
    .regex(/^PSL-[A-Za-z0-9]+-[A-Za-z0-9]+$/i, 'Paste a PodoCRM code like PSL-9R76E-PPAD2'),
});

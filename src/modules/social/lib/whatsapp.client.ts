import { apiFetch } from '@/shared/lib/fetcher';
import { WHATSAPP_API_ROUTE } from '../hooks/use-whatsapp';
import type {
  SendWhatsAppInput,
  SendWhatsAppResult,
  WhatsAppConversationItem,
  WhatsAppOverview,
} from '../types/whatsapp';

/** The Refresh button: Meta is asked now, at most once in five minutes. */
export function readWhatsAppAgain(): Promise<WhatsAppOverview> {
  return apiFetch<WhatsAppOverview>(`${WHATSAPP_API_ROUTE}?fresh=1`);
}

/** `conversationId`: the open chat that this answers. */
export function sendWhatsAppMessage(
  input: SendWhatsAppInput & { conversationId?: string }
): Promise<SendWhatsAppResult> {
  return apiFetch<SendWhatsAppResult>(`${WHATSAPP_API_ROUTE}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
}

export function assignWhatsAppChat(conversationId: string, assigneeId: string | null) {
  return apiFetch<WhatsAppConversationItem>(
    `${WHATSAPP_API_ROUTE}/conversations/${conversationId}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ assigneeId }),
    }
  );
}

/** Answers a chat that comes from PodoCRM (`viaCrm`). */
export function replyThroughCrm(conversationId: string, text: string) {
  return apiFetch<{ messageId: string }>(
    `${WHATSAPP_API_ROUTE}/conversations/${conversationId}/reply`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    }
  );
}

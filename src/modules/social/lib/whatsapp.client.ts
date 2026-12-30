import { apiFetch } from '@/shared/lib/fetcher';
import { WHATSAPP_API_ROUTE } from '../hooks/use-whatsapp';
import type { SendWhatsAppInput, SendWhatsAppResult, WhatsAppOverview } from '../types/whatsapp';

/** The Refresh button: Meta is asked now, at most once in five minutes. */
export function readWhatsAppAgain(): Promise<WhatsAppOverview> {
  return apiFetch<WhatsAppOverview>(`${WHATSAPP_API_ROUTE}?fresh=1`);
}

export function sendWhatsAppMessage(input: SendWhatsAppInput): Promise<SendWhatsAppResult> {
  return apiFetch<SendWhatsAppResult>(`${WHATSAPP_API_ROUTE}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
}

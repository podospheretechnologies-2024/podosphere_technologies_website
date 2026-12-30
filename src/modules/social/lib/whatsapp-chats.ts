import type { WhatsAppConversationItem } from '../types/whatsapp';

/** The chat to show by itself: the first one, but not right after someone gave one away. */
export function firstChatId(
  shown: Pick<WhatsAppConversationItem, 'id'>[],
  selectedId: string | null,
  givenTo: string | null
): string | null {
  return selectedId ?? (givenTo === null ? (shown[0]?.id ?? null) : null);
}

/** What the page says about where a reply goes out from. */
export function repliesFrom(viaCrm: boolean, replyNumber: string | null | undefined): string {
  if (viaCrm) return 'Replies here go out through PodoCRM, from its number';
  return replyNumber
    ? `Replies here are sent from ${replyNumber}`
    : 'Replies here are sent from the number this person wrote to';
}

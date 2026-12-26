/**
 * PS-14: only comments that ask for something get a reply SLA. Emoji-only or very short reactions
 * ("🔥", "nice", "❤️❤️") still land in the inbox but do not start an SLA clock. DMs always do.
 */
export function commentNeedsReply(text: string): boolean {
  const words = text
    .replace(/[\p{Extended_Pictographic}\u200d\ufe0f\p{P}\p{S}]/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return false;
  if (text.includes('?')) return true;
  return words.length >= 3 || words.join(' ').length >= 12;
}

export interface InboundSlaChange {
  slaDueAt?: Date;
  firstResponseAt?: null;
  slaBreachedAt?: null;
}

/**
 * SLA fields to write when a customer message lands on an existing thread. After we answered, a
 * new message starts a new clock. A second message while we still owe an answer changes nothing,
 * so writing again never buys us more time.
 */
export function slaChangeForInbound(
  thread: {
    lastDirection: string | null;
    firstResponseAt: Date | null;
    slaDueAt: Date | null;
  } | null,
  needsReply: boolean,
  dueAt: Date
): InboundSlaChange {
  if (!thread || !needsReply) return {};
  const answered = thread.firstResponseAt !== null || thread.lastDirection === 'outbound';
  if (answered) return { slaDueAt: dueAt, firstResponseAt: null, slaBreachedAt: null };
  return thread.slaDueAt ? {} : { slaDueAt: dueAt };
}

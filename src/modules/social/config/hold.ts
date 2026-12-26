/**
 * "[HOLD: what is missing]" at the start of a post means that a fact still has to be filled in or
 * checked. Such a post stays an editable draft: it cannot be approved, sent to the client,
 * scheduled or published.
 */
export const HOLD_MESSAGE = 'Finish the [HOLD] part first';

/** Spaces and characters that nobody sees may come before it. */
const HOLD_START = /^[\s\p{Cf}]*\[\s*HOLD/iu;

export function isOnHold(text: string | null | undefined): boolean {
  return HOLD_START.test(text ?? '');
}

/** True when any part of the post is on hold: a channel's text, a comment or the first comment. */
export function hasHold(
  parts: readonly { content: string; firstComment?: string | null }[]
): boolean {
  return parts.some((part) => isOnHold(part.content) || isOnHold(part.firstComment));
}

import { channelOptionTexts, readChannelOptions } from './channel-options';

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

/**
 * True when any part of the post is on hold: a channel's text, a comment, the first comment or a
 * title in the channel options (`settings` as stored).
 */
export function hasHold(
  parts: readonly { content: string; firstComment?: string | null; settings?: unknown }[]
): boolean {
  return parts.some((part) =>
    [
      part.content,
      part.firstComment,
      ...channelOptionTexts(readChannelOptions(part.settings)),
    ].some(isOnHold)
  );
}

// Loop protection: two bots answering each other must not run up a bill.

export const AUTO_REPLY_WINDOW_MS = 60 * 60 * 1000;
/** Automatic replies one contact can get in the window, all rules together. */
export const AUTO_REPLY_MAX_PER_WINDOW = 5;
/** The same reply is not repeated to one contact within this time. */
export const AUTO_REPLY_REPEAT_MS = 2 * 60 * 1000;

/** `recent` = automatic replies already stored for this chat. */
export function autoReplyAllowed(
  recent: { body: string; timestamp: Date }[],
  nextBody: string,
  now: Date = new Date()
): boolean {
  const age = (row: { timestamp: Date }) => now.getTime() - row.timestamp.getTime();
  const inWindow = recent.filter((row) => age(row) < AUTO_REPLY_WINDOW_MS);
  if (inWindow.length >= AUTO_REPLY_MAX_PER_WINDOW) return false;
  return !inWindow.some((row) => row.body === nextBody && age(row) < AUTO_REPLY_REPEAT_MS);
}

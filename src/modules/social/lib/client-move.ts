import { ApiError } from '@/shared/lib/fetcher';

/** End of the server's answer when a channel or ad account already belongs to someone else. */
export const CONFIRM_MOVE = 'Confirm the move to continue.';

/** What the server wants a yes to, or null when the error is about something else. */
export function moveToConfirm(error: unknown): string | null {
  return error instanceof ApiError && error.status === 409 && error.message.endsWith(CONFIRM_MOVE)
    ? error.message
    : null;
}

/**
 * Saves a client's channels and ad accounts. For each move the server questions, `ask` decides;
 * a yes is sent back with the exact question, so it covers nothing the admin has not seen.
 */
export async function saveWithMoves(
  send: (confirmed: string[]) => Promise<unknown>,
  ask: (question: string) => boolean
): Promise<void> {
  const confirmed: string[] = [];
  for (;;) {
    try {
      await send(confirmed);
      return;
    } catch (error) {
      const question = moveToConfirm(error);
      if (!question || confirmed.includes(question)) throw error;
      if (!ask(question.replace(CONFIRM_MOVE, '\n\nMove to this client?'))) throw error;
      confirmed.push(question);
    }
  }
}

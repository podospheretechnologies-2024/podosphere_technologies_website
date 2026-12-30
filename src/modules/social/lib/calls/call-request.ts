import type { CallWith } from './call-client';

/*
 * The Call button is in a chat, and the call itself lives in the shell of the workspace, so that it
 * goes on while the person opens other pages. This is the way from the one to the other.
 */

export interface CallRequest extends CallWith {
  conversationId: string;
}

/** Null when the call starts, else why it does not. */
type Handler = (request: CallRequest) => string | null;

let handler: Handler | null = null;

/** For the shell. Returns the stop. */
export function takeCallRequests(take: Handler): () => void {
  handler = take;
  return () => {
    if (handler === take) handler = null;
  };
}

export function requestCall(request: CallRequest): string | null {
  // Calls were switched on after this page was opened.
  return handler ? handler(request) : 'Reload this page first, then call again.';
}

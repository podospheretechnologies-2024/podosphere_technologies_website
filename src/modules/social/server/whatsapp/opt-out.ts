const OPT_OUT_KEYWORDS = new Set(['STOP', 'UNSUBSCRIBE', 'CANCEL', 'END', 'QUIT']);

export function isBroadcastOptOut(body: string): boolean {
  const token = body.trim().toUpperCase().replace(/[.!]+$/, '');
  return OPT_OUT_KEYWORDS.has(token);
}

/**
 * On a number where PodoCRM's bot talks, "Cancel" or "End" is an answer to the bot: only the words
 * that PodoCRM itself takes as STOP count there, and never a pressed button.
 */
const CRM_OPT_OUT = new Set(['STOP', 'UNSUBSCRIBE', 'STOP ALL', 'STOP PROMOTIONS']);

export function isCrmOptOut(body: string, pressedButton: boolean): boolean {
  return !pressedButton && CRM_OPT_OUT.has(body.trim().toUpperCase().replace(/[.!]+$/, ''));
}

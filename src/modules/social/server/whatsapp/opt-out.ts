const OPT_OUT_KEYWORDS = new Set(['STOP', 'UNSUBSCRIBE', 'CANCEL', 'END', 'QUIT']);

export function isBroadcastOptOut(body: string): boolean {
  const token = body.trim().toUpperCase().replace(/[.!]+$/, '');
  return OPT_OUT_KEYWORDS.has(token);
}

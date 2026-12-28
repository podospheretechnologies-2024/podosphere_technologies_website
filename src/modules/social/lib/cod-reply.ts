/** What a customer answered to "Reply YES to keep it, or NO to cancel". */
export type CodAnswer = 'yes' | 'no';

const YES = new Set(['yes', 'y', 'haan', 'haa', 'han', 'confirm', 'yes confirm', 'confirm order', 'yes keep it', 'keep it', 'हां', 'हाँ']);
const NO = new Set(['no', 'n', 'nahi', 'nahin', 'no cancel', 'no cancel it', 'cancel order', 'cancel my order', 'cancel it', 'no cancel order', 'नहीं', 'नही']);

/**
 * Only whole, plain answers count: "no" is one, "no problem" is not. Anything longer is left to a
 * person, because a cancelled order cannot be brought back.
 */
export function readCodAnswer(body: string): CodAnswer | null {
  const text = plain(body);
  if (YES.has(text)) return 'yes';
  return NO.has(text) ? 'no' : null;
}

/** "CANCEL" alone is also how people stop broadcasts. */
export const isPlainCancel = (body: string): boolean => plain(body) === 'cancel';

function plain(body: string): string {
  return body
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

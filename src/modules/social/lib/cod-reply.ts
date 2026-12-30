/**
 * What a customer answered to "Reply YES to keep it, or NO to cancel".
 * `unclear`: it may be a NO. A person has to read it.
 */
export type CodAnswer = 'yes' | 'no' | 'unclear';

const YES = new Set(['yes', 'y', 'haan', 'haa', 'han', 'confirm', 'yes confirm', 'confirm order', 'yes keep it', 'keep it', 'हां', 'हाँ']);
const NO = new Set(['no', 'n', 'nahi', 'nahin', 'cancel order', 'cancel my order', 'cancel it', 'नहीं', 'नही']);
/** A clear NO on a button. Typed without a comma, "no cancel order" can also mean "keep it". */
const NO_BUTTON = new Set(['cancel', 'no cancel', 'no cancel it', 'no cancel order']);
const MAYBE_NO =
  /(^| )(no|nope|not|na|nah|nai|nhi|nhin|nahi|nahin|mat|dont|don t|can[cs]\S*|नहीं|नही|नहि|ना|न|मत|रद्द|कैंस\S*|कैन्स\S*)( |$)/;

/**
 * Only whole, plain answers are a clear yes or no, because a cancelled order cannot be brought
 * back. "CANCEL" alone is unclear too: it is also how people stop broadcasts.
 */
export function readCodAnswer(body: string, pressedButton = false): CodAnswer | null {
  const text = body
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (YES.has(text)) return 'yes';
  if (NO.has(text) || (pressedButton && NO_BUTTON.has(text))) return 'no';
  return MAYBE_NO.test(text) ? 'unclear' : null;
}

/** Checks that the report and the calendar ideas share. Pure. */

/** Devanagari digits as 0 to 9. */
const plainDigits = (text: string) =>
  text.replace(/[\u0966-\u096f]/g, (digit) => String(digit.charCodeAt(0) - 0x0966));

const NUMBER = /\d[\d,]*(?:\.\d+)?/g;

function numbersOf(text: string): [key: string, words: string][] {
  return (plainDigits(text).match(NUMBER) ?? []).map((words) => [
    String(Number(words.replace(/,/g, ''))),
    words.replace(/,+$/, ''),
  ]);
}

/**
 * Finds every number that `known` does not have. Stricter than `unknownFacts`, for texts that say
 * what was read: there a number is either in the material or made up.
 */
export function numberFinder(known: string): (text: string) => string[] {
  const keys = new Set(numbersOf(known).map(([key]) => key));
  return (text) => numbersOf(text).flatMap(([key, words]) => (keys.has(key) ? [] : [words]));
}

/** Cuts long texts so that all of them fit together; what a short one leaves goes to the others. */
export function fairCut(texts: readonly string[], budget: number): string[] {
  const limits = new Map<number, number>();
  let left = Math.max(0, budget);
  const order = texts.map((text, index) => ({ index, length: text.length }));
  order.sort((a, b) => a.length - b.length);
  order.forEach(({ index, length }, place) => {
    const limit = Math.min(length, Math.floor(left / (order.length - place)));
    limits.set(index, limit);
    left -= limit;
  });
  return texts.map((text, index) => text.slice(0, limits.get(index)));
}

const MIN_HOST_NAME = 8;

/** "rivalsarees.in" → "rivalsarees". Null for a short name, which can be a common word. */
export function hostLabel(url: string): string | null {
  if (!URL.canParse(url)) return null;
  const label = new URL(url).hostname.replace(/^www\./, '').split('.')[0];
  return label.replace(/[^a-z0-9]/g, '').length >= MIN_HOST_NAME ? label : null;
}

/** Whole percents that add up to 100; empty when there is nothing to share out. */
export function toHundred(shares: readonly number[]): number[] {
  const clean = shares.map((share) => (Number.isFinite(share) && share > 0 ? share : 0));
  const total = clean.reduce((sum, share) => sum + share, 0);
  if (total === 0) return shares.map(() => 0);
  const exact = clean.map((share) => (share / total) * 100);
  const whole = exact.map(Math.floor);
  const missing = 100 - whole.reduce((sum, share) => sum + share, 0);
  const byRest = exact
    .map((share, index) => ({ index, rest: share - whole[index] }))
    .sort((a, b) => b.rest - a.rest || a.index - b.index);
  for (const { index } of byRest.slice(0, missing)) whole[index] += 1;
  return whole;
}

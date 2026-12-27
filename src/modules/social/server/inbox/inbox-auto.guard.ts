/**
 * Checks on an AI answer before it may go out without a person. Anything doubtful is kept as a
 * draft for the team.
 */

/** "₹५,००० and 2.0" → ["5000", "2"]: every number, in any script, without separators. */
function numbers(text: string): string[] {
  const latin = text.replace(/\p{Nd}/gu, (digit) => String(digitValue(digit)));
  return [...latin.matchAll(/\d[\d,]*(?:\.\d+)?/g)].map(([number]) =>
    number.replace(/,/g, '').replace(/\.0+$/, '')
  );
}

/** Unicode keeps the ten digits of a script next to each other, starting at a zero. */
function digitValue(digit: string): number {
  let code = digit.codePointAt(0) ?? 0;
  let value = 0;
  while (value < 9 && /\p{Nd}/u.test(String.fromCodePoint(code - 1))) {
    code -= 1;
    value += 1;
  }
  return value;
}

/** Returns why the answer needs a person, or null when it may be sent. */
export function aiAnswerProblem(answer: string, facts: string, maxLength: number): string | null {
  const text = answer.trim();
  if (!text) return 'The AI had no answer.';
  if (text.length > maxLength) return 'The AI answer is too long.';
  if (/\[[^\]]*\]|\{\{|<[a-z_ ]+>/i.test(text)) return 'The AI answer has a blank to fill in.';
  const factsLower = facts.toLowerCase();
  const links = text.match(/(?:https?:\/\/|www\.)\S+|[\p{L}\d-]{2,}\.[a-z]{2,}\b\S*/giu) ?? [];
  const cleanLink = (link: string) => link.toLowerCase().replace(/[.,!?)]+$/, '');
  if (links.some((link) => !factsLower.includes(cleanLink(link)))) {
    return 'The AI answer has a link that is not in the brand kit.';
  }
  const known = new Set(numbers(facts));
  const unknown = numbers(text).find((number) => !known.has(number));
  if (unknown) return `The AI answer has a number that is not in the brand kit (${unknown}).`;
  return null;
}

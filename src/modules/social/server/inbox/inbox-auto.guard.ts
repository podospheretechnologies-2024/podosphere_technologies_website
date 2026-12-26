/**
 * Checks on an AI answer before it may go out without a person. Anything doubtful is kept as a
 * draft for the team.
 */

/** Numbers of three digits or more, or next to a money / percent sign, without separators. */
function importantNumbers(text: string): string[] {
  const found = text.matchAll(
    /(₹|rs\.?|inr|\$)?\s?(\d[\d,]*(?:\.\d+)?)\s?(%|k\b|lakh|lac|crore)?/giu
  );
  return [...found]
    .filter(([, sign, digits, unit]) => sign || unit || digits.replace(/\D/g, '').length >= 3)
    .map(([, , digits]) => digits.replace(/,/g, '').replace(/\.0+$/, ''));
}

/** Returns why the answer needs a person, or null when it may be sent. */
export function aiAnswerProblem(answer: string, facts: string, maxLength: number): string | null {
  const text = answer.trim();
  if (!text) return 'The AI had no answer.';
  if (text.length > maxLength) return 'The AI answer is too long.';
  if (/\[[^\]]*\]|\{\{|<[a-z_ ]+>/i.test(text)) return 'The AI answer has a blank to fill in.';
  const factsLower = facts.toLowerCase();
  const links =
    text.match(/(?:https?:\/\/|www\.)\S+|\b[\w-]+\.(?:com|in|org|net|co|io)\b\S*/gi) ?? [];
  const cleanLink = (link: string) => link.toLowerCase().replace(/[.,!?)]+$/, '');
  if (links.some((link) => !factsLower.includes(cleanLink(link)))) {
    return 'The AI answer has a link that is not in the brand kit.';
  }
  const known = new Set(
    importantNumbers(facts).concat(facts.replace(/,/g, '').match(/\d+/g) ?? [])
  );
  const unknown = importantNumbers(text).find((number) => !known.has(number));
  if (unknown) return `The AI answer has a number that is not in the brand kit (${unknown}).`;
  return null;
}

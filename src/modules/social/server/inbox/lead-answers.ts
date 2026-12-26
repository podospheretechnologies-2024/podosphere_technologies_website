import type { LeadAnswer } from '../../types/lead';

const MAX_ANSWERS = 20;

/** Already shown as the lead's name, email and phone. */
const CONTACT_FIELDS = new Set([
  'full_name',
  'name',
  'first_name',
  'last_name',
  'email',
  'phone',
  'phone_number',
]);

/** Meta sends question keys like "what_is_your_budget?". */
function questionText(key: string): string {
  const text = key.replace(/_+/g, ' ').trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The form's own questions and answers, from a saved lead's payload. */
export function leadAnswers(payload: unknown): LeadAnswer[] {
  const answers = (payload as { answers?: unknown } | null)?.answers;
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) return [];
  return Object.entries(answers)
    .filter(
      (entry): entry is [string, string] =>
        typeof entry[1] === 'string' && Boolean(entry[1].trim()) && !CONTACT_FIELDS.has(entry[0])
    )
    .slice(0, MAX_ANSWERS)
    .map(([key, answer]) => ({
      question: questionText(key).slice(0, 300),
      answer: answer.trim().slice(0, 1000),
    }));
}

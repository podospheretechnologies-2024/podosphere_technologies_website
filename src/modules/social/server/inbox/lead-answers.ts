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

const payloadOf = (payload: unknown): Record<string, unknown> =>
  payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};

/** The tick boxes of the form's own terms, shown with the answers. */
export function leadConsents(payload: unknown): LeadAnswer[] {
  const { consents } = payloadOf(payload);
  if (!Array.isArray(consents)) return [];
  return consents.slice(0, MAX_ANSWERS).flatMap((consent) => {
    const { key, agreed } = payloadOf(consent);
    if (typeof key !== 'string' || !key.trim()) return [];
    return [{ question: questionText(key).slice(0, 300), answer: agreed === true ? 'Yes' : 'No' }];
  });
}

export function leadFormName(payload: unknown): string | null {
  const name = payloadOf(payload).form_name;
  return typeof name === 'string' && name.trim() ? name.trim() : null;
}

/** How a lead reached us, for the badges on the Leads page. */
export function leadOrigin(row: {
  payload?: unknown;
  formId?: string | null;
  catchUpAt?: Date | null;
}) {
  const payload = payloadOf(row.payload);
  return {
    formId: row.formId ?? (payload.form_id ? String(payload.form_id) : null),
    /** False when an ad brought it; null when Meta did not say. */
    organic: typeof payload.is_organic === 'boolean' ? payload.is_organic : null,
    fromInstagram: payload.platform === 'ig',
    /** Found by the catch-up, because Meta's webhook never came. */
    recovered: Boolean(row.catchUpAt),
  };
}

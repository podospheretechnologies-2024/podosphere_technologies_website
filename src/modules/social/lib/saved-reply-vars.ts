export const SAVED_REPLY_TITLE_MAX = 120;
export const SAVED_REPLY_BODY_MAX = 8000;

export const SAVED_REPLY_VARIABLES = ['name', 'client', 'me'] as const;
export type SavedReplyVariable = (typeof SAVED_REPLY_VARIABLES)[number];

export interface SavedReplyValues {
  contactName: string | null;
  clientName: string | null;
  userName: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f-]{27}$/i;

/** The first word that is a word: "🌸 Riya" is Riya, and a bare number is nobody's name. */
function firstName(name: string | null): string | null {
  const word = name?.split(/\s+/).find((part) => /\p{L}/u.test(part));
  if (!word || UUID.test(word)) return null;
  return word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{M}\p{N}.]+$/gu, '');
}

/** Puts the names into a saved reply. Anything else in braces stays as typed. */
export function fillSavedReply(body: string, values: SavedReplyValues): string {
  const isUnnamedVisitor = values.contactName?.trim().startsWith('Website visitor');
  const known: Record<SavedReplyVariable, string | null> = {
    name: (!isUnnamedVisitor && firstName(values.contactName)) || 'there',
    client: values.clientName?.trim() || null,
    me: firstName(values.userName),
  };

  let text = body;
  for (const variable of SAVED_REPLY_VARIABLES) {
    if (known[variable]) continue;
    // The space next to it goes too, so no gap is left.
    text = text.replace(new RegExp(`^\\{${variable}\\} ?| ?\\{${variable}\\}`, 'gm'), '');
  }
  // One pass, so a name that itself holds "{me}" stays as it is.
  return text.replace(/\{(name|client|me)\}/g, (_, variable: SavedReplyVariable) => {
    return known[variable] ?? '';
  });
}

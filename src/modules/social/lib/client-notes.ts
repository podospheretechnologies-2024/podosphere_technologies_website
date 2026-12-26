export interface ClientNote {
  at: string;
  text: string;
}

/** Notes a client left on a post in the portal, oldest first. Stored in `SocialPost.settings`. */
export function readClientNotes(settings: unknown): ClientNote[] {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return [];
  const notes = (settings as { clientNotes?: unknown }).clientNotes;
  if (!Array.isArray(notes)) return [];
  return notes
    .filter(
      (item): item is ClientNote =>
        !!item &&
        typeof item === 'object' &&
        typeof (item as { at?: unknown }).at === 'string' &&
        typeof (item as { text?: unknown }).text === 'string'
    )
    .map((item) => ({ at: item.at, text: item.text }));
}

/** Post settings for a new run of a repeating post: notes belong to the run they were written on. */
export function withoutClientNotes(settings: unknown): Record<string, unknown> {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return {};
  return Object.fromEntries(Object.entries(settings).filter(([key]) => key !== 'clientNotes'));
}

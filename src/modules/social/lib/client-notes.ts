export interface ClientNote {
  at: string;
  text: string;
  /**
   * 'change': the client sent the post back with this text; 'answered' once they or the agency
   * approved it after that. Without it, just a note.
   */
  kind?: 'change' | 'answered';
  /** The slide of a carousel the change is about, counted from 1. */
  slide?: number;
  /** With a change: the time the post was planned for when the client asked. */
  plannedFor?: string;
}

/** "Slide 3: other photo", for messages that hold only text. */
export function noteWithSlide(text: string, slide?: number): string {
  return slide ? `Slide ${slide}: ${text}` : text;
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
    .map((item) => ({
      at: item.at,
      text: item.text,
      ...(item.kind === 'change' || item.kind === 'answered' ? { kind: item.kind } : {}),
      ...(Number.isInteger(item.slide) && item.slide! > 0 ? { slide: item.slide } : {}),
      ...(typeof item.plannedFor === 'string' ? { plannedFor: item.plannedFor } : {}),
    }));
}

/**
 * The last change the client asked for, or null. It stays on the post through every edit, so a post
 * that has one and waits for the client (again) is a new version of what they sent back.
 */
export function lastChangeRequest(notes: readonly ClientNote[]): ClientNote | null {
  return notes.filter((note) => note.kind === 'change').at(-1) ?? null;
}

/** The planned date of a repeating post that was approved late, so the series keeps its rhythm. */
export function readSeriesDate(settings: unknown): Date | null {
  const value = (settings as { seriesDate?: unknown } | null)?.seriesDate;
  const date = typeof value === 'string' ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
}

/** Post settings for a new run of a repeating post: notes and dates belong to the run they were on. */
export function settingsForNextRun(settings: unknown): Record<string, unknown> {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return {};
  return Object.fromEntries(
    Object.entries(settings).filter(([key]) => key !== 'clientNotes' && key !== 'seriesDate')
  );
}

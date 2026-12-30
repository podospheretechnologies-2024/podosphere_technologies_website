/** What was typed into a form over saved values, apart from what is saved. Pure. */

export type FormValues = Record<string, string | boolean>;

export type Edits<T extends FormValues> = {
  [K in keyof T]?: {
    value: T[K];
    /** What was saved when the person started to change it. */
    from: T[K];
  };
};

const keysOf = <T extends FormValues>(edits: Edits<T>) => Object.keys(edits) as (keyof T)[];

export function withEdit<T extends FormValues, K extends keyof T>(
  edits: Edits<T>,
  saved: T,
  key: K,
  value: T[K]
): Edits<T> {
  const { [key]: before, ...others } = edits;
  // Typed back to what is saved: not a change any more.
  if (value === saved[key]) return others as Edits<T>;
  return { ...edits, [key]: { value, from: before ? before.from : saved[key] } };
}

/** Only what differs from what is saved, so a save never sends a field nobody touched. */
export function changesOf<T extends FormValues>(edits: Edits<T>, saved: T): Partial<T> {
  return Object.fromEntries(
    keysOf(edits).flatMap((key) => {
      const { value } = edits[key]!;
      return value === saved[key] ? [] : [[key, value]];
    })
  ) as Partial<T>;
}

/** Changed fields that somebody else saved something new in meanwhile. */
export function conflictsOf<T extends FormValues>(edits: Edits<T>, saved: T): (keyof T)[] {
  const changes = changesOf(edits, saved);
  return keysOf(edits).filter((key) => key in changes && edits[key]!.from !== saved[key]);
}

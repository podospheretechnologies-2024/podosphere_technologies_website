const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * What a form shows when its saved values are read again. `before`: the saved values it was filled
 * with the last time. Someone who typed keeps every word, also when the saved values changed.
 */
export function keepTyped<T>(form: T | null, before: T | null, saved: T): T {
  return form === null || same(form, before) ? saved : form;
}

/** The same for one form per client: a client who is new, renamed or gone follows the saved list. */
export function keepTypedRows<T extends { customerId: string }>(
  rows: T[],
  before: T[],
  saved: T[]
): T[] {
  const of = (list: T[], id: string) => list.find((row) => row.customerId === id) ?? null;
  return saved.map((row) => keepTyped(of(rows, row.customerId), of(before, row.customerId), row));
}

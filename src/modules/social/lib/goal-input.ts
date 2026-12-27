/** What was typed in a goal field: a number, `null` for an empty field (no goal), or what is wrong. */
export function readGoal(
  label: string,
  raw: string,
  { max, whole }: { max: number; whole: boolean }
): { value: number | null } | { error: string } {
  // People write 25,000 and ₹25,000.
  const text = raw.trim().replace(/^₹\s*/, '').replace(/,/g, '');
  if (!text) return { value: null };
  if (!/^\d+(\.\d+)?$/.test(text) || (whole && !Number.isInteger(Number(text)))) {
    return { error: `${label}: enter a ${whole ? 'whole ' : ''}number of 0 or more, or leave it empty.` };
  }
  const value = Number(text);
  if (value > max) return { error: `${label}: at most ${max.toLocaleString('en-IN')}.` };
  return { value };
}

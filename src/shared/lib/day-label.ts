/** "26 Dec 2026" for a YYYY-MM-DD day, the same in every time zone. */
export function dayLabel(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function dayRangeLabel(from: string, to: string): string {
  return `${dayLabel(from)} to ${dayLabel(to)}`;
}

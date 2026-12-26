/** One line about a run that made drafts from the content sheet. */
export function sheetDraftsText(result: {
  created: number;
  skipped: { reason: string }[];
  message: string | null;
}): string {
  if (result.message) return result.message;
  const { created, skipped } = result;
  if (created === 0 && skipped.length === 0) return 'No dated rows in the next 30 days.';

  const reasons = new Map<string, number>();
  for (const { reason } of skipped) reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
  const added =
    created === 0
      ? 'No new drafts.'
      : `Added ${created} draft${created === 1 ? '' : 's'} to the Calendar.`;
  if (skipped.length === 0) return added;
  const details = [...reasons].map(([reason, count]) => `${reason} (${count})`).join(', ');
  return `${added} Skipped ${skipped.length} row${skipped.length === 1 ? '' : 's'}: ${details}.`;
}

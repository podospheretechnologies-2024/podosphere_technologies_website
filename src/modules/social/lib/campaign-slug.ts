/** "Asha Beauty & Co" → "asha-beauty-co", the utm_campaign of a client's links. */
export function campaignSlug(name: string | null | undefined): string {
  if (!name?.trim()) return '';
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

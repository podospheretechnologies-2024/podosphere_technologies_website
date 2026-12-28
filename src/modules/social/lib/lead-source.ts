const LABELS: Record<string, string> = {
  // Instagram leads come through the same Meta form, with the same source.
  facebook: 'Facebook or Instagram form',
  meta_lead_form: 'Facebook or Instagram form',
  instagram: 'Instagram form',
  whatsapp: 'WhatsApp',
  whatsapp_ad: 'WhatsApp ad',
  ctwa: 'WhatsApp ad',
  website: 'Website',
};

/** Where a lead came from, in the client's words. */
export function leadSourceLabel(source: string): string {
  const words = source.replace(/[_-]+/g, ' ').trim();
  return LABELS[source] ?? (words ? words[0]!.toUpperCase() + words.slice(1) : 'Other');
}

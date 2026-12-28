export interface LeadFilters {
  stage: string;
  source: string;
  formId: string;
  search: string;
}

export const NO_LEAD_FILTERS: LeadFilters = { stage: '', source: '', formId: '', search: '' };

/** Enough of a lead to ask for the ones after it. */
export interface LeadMark {
  id: string;
  createdAt: string;
}

/** One answer of the leads board. The counts are of all leads that match, not only of this page. */
export interface LeadPage<T> {
  leads: T[];
  more: boolean;
  counts: Record<string, number>;
  sources: string[];
}

export const hasLeadFilters = (filters: LeadFilters): boolean =>
  Object.values(filters).some(Boolean);

export function leadsUrl(filters: LeadFilters, after?: LeadMark | null): string {
  const params = new URLSearchParams(
    Object.entries(filters).filter(([, value]) => value !== '') as [string, string][]
  );
  if (after) {
    params.set('before', after.createdAt);
    params.set('beforeId', after.id);
  }
  const query = params.toString();
  return `/api/social/leads${query ? `?${query}` : ''}`;
}

/** The last lead of a page when more follow, null at the end of the list. */
export function markAfter<T extends LeadMark>({ leads, more }: LeadPage<T>): LeadMark | null {
  const last = more ? leads.at(-1) : undefined;
  return last ? { id: last.id, createdAt: last.createdAt } : null;
}

/** Newest first. A lead that is in both lists is taken from `next`. */
export function mergeLeads<T extends LeadMark>(shown: T[], next: T[]): T[] {
  const byId = new Map([...shown, ...next].map((lead) => [lead.id, lead]));
  return [...byId.values()].sort(
    (a, b) => b.createdAt.localeCompare(a.createdAt) || (a.id < b.id ? 1 : -1)
  );
}

const SOURCE_LABELS: Record<string, string> = {
  facebook: 'Facebook form',
  meta_lead_form: 'Facebook form',
  whatsapp_ad: 'WhatsApp ad',
  ctwa: 'WhatsApp ad',
  website: 'Website',
};

export const leadSourceLabel = (source: string): string => SOURCE_LABELS[source] ?? source;

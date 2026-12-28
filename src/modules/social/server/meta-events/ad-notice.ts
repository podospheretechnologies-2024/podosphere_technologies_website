import { asJson, asList, asText, type Json } from './meta-event.parse';

const FIELD_LABELS: Record<string, string> = {
  with_issues_ad_objects: 'Problem with an ad',
  in_process_ad_objects: 'Meta is still working on an ad',
  effective_status: 'Ad status changed',
  ad_recommendations: 'Suggestion from Meta',
  creative_fatigue: 'People have seen this ad too often',
};

const LEVELS: Record<string, string> = {
  campaign: 'campaign',
  ad_set: 'ad set',
  adset: 'ad set',
  ad: 'ad',
  creative: 'creative',
};

export interface AdNotice {
  label: string;
  /** "ad 123", or null when Meta did not say. */
  subject: string | null;
  message: string | null;
}

const words = (value: string) => value.replace(/_+/g, ' ').trim().toLowerCase();

/** Meta documents the shape of recommendations only, so everything here is optional. */
export function readAdNotice(field: string, payload: unknown): AdNotice {
  const value: Json = asJson(payload);
  const objectId =
    asText(asList(value.ad_object_ids)[0]) ??
    asText(value.ad_object_id) ??
    asText(value.object_id) ??
    asText(value.ad_id) ??
    asText(value.id);
  const level = LEVELS[(asText(value.level) ?? asText(value.object_type) ?? '').toLowerCase()];
  const status =
    asText(value.effective_status) ?? asText(value.status_name) ?? asText(value.status);
  const type = asText(value.recommendation_type);
  const message =
    asText(value.recommendation_message) ??
    asText(value.error_summary) ??
    asText(value.error_message) ??
    asText(value.message) ??
    (status && `Now ${words(status)}`) ??
    (type && words(type));
  return {
    label: FIELD_LABELS[field] ?? 'Notice',
    subject: objectId ? `${level ?? 'ad object'} ${objectId.slice(0, 40)}` : null,
    message: message ? message.slice(0, 300) : null,
  };
}

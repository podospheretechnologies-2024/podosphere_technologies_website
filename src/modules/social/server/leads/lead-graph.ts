import 'server-only';
import type { SocialIntegration } from '@/generated/prisma/client';
import { getServerEnv } from '@/shared/lib/env';
import { graphConfig } from '../inbox/meta-channel';
import { integrationService } from '../integrations/integration.service';
import { graphGet } from '../integrations/providers/meta/graph-client';
import { mayUseServerCredentials } from '../operator-credentials';

const LEAD_FIELDS =
  'field_data,ad_id,ad_name,adset_name,campaign_id,campaign_name,form_id,created_time';
/** Asked for on top; Meta refuses the whole call when it does not know one of them. */
const LEAD_FIELDS_ALL = `${LEAD_FIELDS},adset_id,is_organic,platform,custom_disclaimer_responses`;
const INVALID_PARAMETER = 100;

/** A lead as Meta gives it, on its own or in the list of its form. */
export interface GraphLead {
  id?: string;
  created_time?: string;
  form_id?: string;
  is_organic?: boolean;
  /** "fb" or "ig". */
  platform?: string;
  field_data?: { name: string; values?: string[] }[];
  custom_disclaimer_responses?: { checkbox_key?: string; is_checked?: unknown }[];
  [field: string]: unknown;
}

/** Meta repeats a malformed token in its error text; ours end up in logs and in the database. */
function withoutToken(error: unknown, token: string): unknown {
  if (error instanceof Error && error.message.includes(token)) {
    error.message = error.message.replaceAll(token, '[token]');
  }
  return error;
}

/**
 * Reads lead data with the Page token. Pages connected before `leads_retrieval` was requested fall
 * back to the server's system-user token, in the operator's own workspace only (see
 * operator-credentials.ts). Throws the last error when no token can read it.
 */
export async function readLeadData<T>(
  organizationId: string,
  page: SocialIntegration | null,
  read: (token: string) => Promise<T>
): Promise<T> {
  const tokens: string[] = [];
  if (page) tokens.push(await integrationService.getAccessToken(page).catch(() => ''));
  const serverToken = getServerEnv().META_SYSTEM_USER_TOKEN;
  if (serverToken && (await mayUseServerCredentials(organizationId))) tokens.push(serverToken);

  let lastError: unknown = new Error('no token can read leads for this Page');
  for (const token of tokens.filter(Boolean)) {
    try {
      return await read(token);
    } catch (error) {
      lastError = withoutToken(error, token);
    }
  }
  throw lastError;
}

/** Reads a lead, or a list of leads, with every field Meta lets us have. */
export async function getLeadFields<T>(
  path: string,
  token: string,
  params: Record<string, string | number | undefined> = {},
  signal?: AbortSignal
): Promise<T> {
  const get = (fields: string) =>
    graphGet<T>(graphConfig(), path, token, { ...params, fields }, signal);
  try {
    return await get(LEAD_FIELDS_ALL);
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code !== INVALID_PARAMETER) throw error;
    return get(LEAD_FIELDS);
  }
}

export const errorText = (error: unknown) =>
  (error instanceof Error ? error.message : 'unknown error').slice(0, 500);

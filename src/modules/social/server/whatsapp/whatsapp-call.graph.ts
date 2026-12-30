import 'server-only';
import { graphErrorText } from '../analytics/insight-rows';
import { GraphApiError, graphGet, graphPost } from '../integrations/providers/meta/graph-client';
import type { Credentials } from './whatsapp.service';

/*
 * Everything the call features ask of Meta. No error line here ever holds how a call connects, a
 * token or a whole phone number.
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/calling
 */

/** Someone waits on the line. */
const TIMEOUT_MS = 8_000;

export type CallNumber = Pick<Credentials, 'graph' | 'token' | 'phoneNumberId'>;

export type CallAction =
  | { action: 'accept'; call_id: string; session: { sdp_type: 'answer'; sdp: string } }
  | { action: 'reject' | 'terminate'; call_id: string };

export interface CallSettings {
  status?: string;
  call_icon_visibility?: string;
  call_hours?: {
    status?: string;
    timezone_id?: string;
    weekly_operating_hours?: { day_of_week?: string; open_time?: string; close_time?: string }[];
  };
  restrictions?: { restrictions_list?: { type?: string; expiration?: number }[] };
}

export interface NumberFacts {
  /** CLOUD_API when the number runs on Meta's servers. */
  platformType: string | null;
  /** Also in use in the WhatsApp Business app on a phone. */
  onBusinessApp: boolean | null;
  /** Such as TIER_250 or TIER_2K. */
  dailyLimit: string | null;
}

async function ask<T>(what: string, request: (signal: AbortSignal) => Promise<T>): Promise<T> {
  try {
    return await request(AbortSignal.timeout(TIMEOUT_MS));
  } catch (error) {
    const known = error instanceof GraphApiError ? error : null;
    console.error(
      `[wa-call] ${what} failed: status=${known?.status ?? 'none'} code=${known?.code ?? 'none'} subcode=${known?.subcode ?? 'none'} trace=${known?.fbtraceId ?? 'none'}`
    );
    throw error;
  }
}

/** Meta said no. Without a clear no (a time-out, its own failure) the step may have worked. */
export function isClearNo(error: unknown): boolean {
  return error instanceof GraphApiError && error.status >= 400 && error.status < 500;
}

const REASONS: Record<number, string> = {
  10: 'Meta has not given this app the right to handle calls yet.',
  100: 'Meta could not use the audio connection of this browser. Try again, or use Chrome.',
  190: 'The connection to WhatsApp has expired. Connect the number again.',
  200: 'Meta has not given this app the right to handle calls yet.',
  138007: 'The audio connection came too late.',
  138021: 'No audio reached Meta from this computer.',
  138038: 'Another app is set to take the calls of this number in Meta Business Suite.',
};

/** For people. */
export function callErrorText(error: unknown): string {
  if (error instanceof GraphApiError) {
    return (error.code && REASONS[error.code]) || `Meta: ${graphErrorText(error)}`;
  }
  return 'Meta did not answer. Try again in a moment.';
}

export async function callAction(number: CallNumber, body: CallAction): Promise<void> {
  await ask(body.action, (signal) =>
    graphPost(
      number.graph,
      `${number.phoneNumberId}/calls`,
      number.token,
      { messaging_product: 'whatsapp', ...body },
      signal
    )
  );
}

export async function readCallSettings(number: CallNumber): Promise<CallSettings> {
  const { calling } = await ask('read settings', (signal) =>
    graphGet<{ calling?: CallSettings }>(
      number.graph,
      `${number.phoneNumberId}/settings`,
      number.token,
      {},
      signal
    )
  );
  return calling ?? {};
}

/** Meta's own switch: customers see a call button in the chat with this number. */
export async function setCalling(number: CallNumber, on: boolean): Promise<void> {
  await ask(on ? 'switch on' : 'switch off', (signal) =>
    graphPost(
      number.graph,
      `${number.phoneNumberId}/settings`,
      number.token,
      { calling: { status: on ? 'ENABLED' : 'DISABLED' } },
      signal
    )
  );
}

interface GraphNumberFacts {
  platform_type?: string;
  is_on_biz_app?: boolean;
  whatsapp_business_manager_messaging_limit?: string;
  messaging_limit_tier?: string;
}

export async function readNumberFacts(number: CallNumber): Promise<NumberFacts> {
  const read = (limitField: string) =>
    ask('read number', (signal) =>
      graphGet<GraphNumberFacts>(
        number.graph,
        number.phoneNumberId,
        number.token,
        { fields: `platform_type,is_on_biz_app,${limitField}` },
        signal
      )
    );
  const facts = await read('whatsapp_business_manager_messaging_limit').catch((error: unknown) => {
    // Older versions of the API know the limit by its former name.
    if (error instanceof GraphApiError && error.code === 100) return read('messaging_limit_tier');
    throw error;
  });
  return {
    platformType: facts.platform_type ?? null,
    onBusinessApp: facts.is_on_biz_app ?? null,
    dailyLimit:
      facts.whatsapp_business_manager_messaging_limit ?? facts.messaging_limit_tier ?? null,
  };
}

import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { decrypt } from '@/shared/lib/crypto';
import { buildSignature } from '@/shared/lib/podo-signature';
import { HttpError } from '@/shared/server/http-error';
import { podoCrmWhatsAppSyncRepository } from './podocrm-whatsapp-sync.repository';

const SIGNED_TIMEOUT_MS = 8_000;
const MAX_AGE_SECONDS = 300;

export function pickString(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return undefined;
}

export function signedPost(
  podocrmBaseUrl: string,
  path: string,
  syncSecretPlain: string,
  body: Record<string, unknown>,
  timeoutMs = SIGNED_TIMEOUT_MS
): Promise<Response> {
  const rawBody = JSON.stringify(body);
  return fetch(`${podocrmBaseUrl.replace(/\/$/, '')}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Podo-Signature': buildSignature(syncSecretPlain, rawBody),
    },
    body: rawBody,
    signal: AbortSignal.timeout(timeoutMs),
  });
}

function parseSignatureHeader(header: string | null): { t: string; v1: string } | null {
  if (!header) return null;
  const parts = Object.fromEntries(
    header.split(',').map((part) => {
      const [key, ...rest] = part.trim().split('=');
      return [key, rest.join('=')];
    })
  );
  return parts.t && parts.v1 ? { t: parts.t, v1: parts.v1 } : null;
}

function matches(syncSecret: string, rawBody: string, { t, v1 }: { t: string; v1: string }) {
  const expected = createHmac('sha256', syncSecret).update(`${t}.${rawBody}`).digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(v1, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * A request of PodoCRM about one number: its body and the pairing whose secret signed it. The
 * workspace always comes from the pairing, never from what the request says.
 */
export async function readSignedRequest<T extends { phone_number_id?: string }>(
  rawBody: string,
  signatureHeader: string | null
) {
  const signature = parseSignatureHeader(signatureHeader);
  if (!signature) throw new HttpError(401, 'Missing X-Podo-Signature');
  const age = Math.abs(Math.floor(Date.now() / 1000) - Number(signature.t));
  if (!Number.isFinite(age) || age > MAX_AGE_SECONDS) {
    throw new HttpError(401, 'Stale X-Podo-Signature');
  }
  let body: T;
  try {
    body = JSON.parse(rawBody) as T;
  } catch {
    throw new HttpError(400, 'Invalid JSON body');
  }
  const phoneNumberId = pickString(body?.phone_number_id);
  if (!phoneNumberId) throw new HttpError(400, 'phone_number_id is required');
  const links = await podoCrmWhatsAppSyncRepository.findByPhoneNumberId(phoneNumberId);
  if (links.length === 0) {
    throw new HttpError(404, 'No linked PodoCRM sync for this phone_number_id');
  }
  const link = links.find((row) => matches(decrypt(row.syncSecret), rawBody, signature));
  if (!link) throw new HttpError(401, 'Invalid X-Podo-Signature');
  return { body, link };
}

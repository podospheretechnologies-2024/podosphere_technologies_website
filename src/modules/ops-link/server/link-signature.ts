import 'server-only';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

/**
 * "Podo Link v1": the shared signing scheme between the Operations Portal (podo_management)
 * and Podo Social. The same scheme is meant for RockitCRM later.
 *
 * - One shared secret: PODO_LINK_SECRET (same value on both servers, at least 32 chars).
 * - SSO handoff token: `base64url(payloadJson).base64url(hmac("sso." + base64url(payloadJson)))`,
 *   valid for 60 seconds and usable once (jti).
 * - Server-to-server calls: headers `x-podo-link-timestamp` (unix seconds) and
 *   `x-podo-link-signature` = hex hmac(`${timestamp}.${METHOD}.${path}.${rawBody}`), 5 minute window.
 *
 * Keep this file in step with `backend/services/podoLinkSignature.js` in podo_management.
 */

export const LINK_TIMESTAMP_HEADER = 'x-podo-link-timestamp';
export const LINK_SIGNATURE_HEADER = 'x-podo-link-signature';
export const LINK_SOURCE_HEADER = 'x-podo-link-source';

const REQUEST_WINDOW_SECONDS = 300;
const MAX_SSO_TTL_SECONDS = 120;

export interface SsoTokenPayload {
  v: 1;
  typ: 'sso';
  iss: string;
  aud: string;
  /** Portal user id. */
  sub: string;
  email: string;
  name: string;
  /** Portal role: admin | employee | client. */
  role: string;
  /** Portal position, e.g. Manager. */
  position?: string | null;
  tenantId?: number | null;
  iat: number;
  exp: number;
  jti: string;
}

function b64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

function hmacHex(secret: string, data: string): string {
  return createHmac('sha256', secret).update(data).digest('hex');
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function signSsoToken(
  secret: string,
  claims: Omit<SsoTokenPayload, 'v' | 'typ' | 'iat' | 'exp' | 'jti'>,
  ttlSeconds = 60,
  now = Math.floor(Date.now() / 1000)
): string {
  const payload: SsoTokenPayload = { v: 1, typ: 'sso', ...claims, iat: now, exp: now + ttlSeconds, jti: randomUUID() };
  const body = b64url(JSON.stringify(payload));
  const sig = createHmac('sha256', secret).update(`sso.${body}`).digest('base64url');
  return `${body}.${sig}`;
}

/** Returns the payload, or null when the token is malformed, forged, expired or for another audience. */
export function verifySsoToken(
  secret: string,
  token: string,
  expectedAudience: string,
  now = Math.floor(Date.now() / 1000)
): SsoTokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const [body, sig] = parts;
  const expected = createHmac('sha256', secret).update(`sso.${body}`).digest('base64url');
  if (!safeEqual(sig, expected)) return null;

  let payload: SsoTokenPayload;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as SsoTokenPayload;
  } catch {
    return null;
  }

  if (payload.v !== 1 || payload.typ !== 'sso' || payload.aud !== expectedAudience) return null;
  if (typeof payload.exp !== 'number' || typeof payload.iat !== 'number') return null;
  if (payload.exp < now || payload.iat > now + 30 || payload.exp - payload.iat > MAX_SSO_TTL_SECONDS) return null;
  if (!payload.email || !payload.jti || !payload.sub) return null;
  return payload;
}

export function signLinkRequest(
  secret: string,
  method: string,
  path: string,
  rawBody: string,
  now = Math.floor(Date.now() / 1000)
): { timestamp: string; signature: string } {
  const timestamp = String(now);
  return { timestamp, signature: hmacHex(secret, `${timestamp}.${method.toUpperCase()}.${path}.${rawBody}`) };
}

export function verifyLinkRequest(
  secret: string,
  input: { method: string; path: string; rawBody: string; timestamp: string | null; signature: string | null },
  now = Math.floor(Date.now() / 1000)
): boolean {
  if (!input.timestamp || !input.signature || !/^\d{9,12}$/.test(input.timestamp)) return false;
  const ts = Number(input.timestamp);
  if (Math.abs(now - ts) > REQUEST_WINDOW_SECONDS) return false;
  const expected = hmacHex(secret, `${input.timestamp}.${input.method.toUpperCase()}.${input.path}.${input.rawBody}`);
  return safeEqual(input.signature, expected);
}

import 'server-only';
import { randomBytes } from 'node:crypto';
import { hashApiToken } from '../api-clients/api-key';

const KEY = /^wsk_[\w-]{43}$/;
const TOKEN = /^[\w-]{43}$/;
const secret = () => randomBytes(32).toString('base64url');

/** The secret a website's server sends. Only the hash is stored. */
export function newWebsiteKey(): { key: string; keyHash: string; keyPrefix: string } {
  const key = `wsk_${secret()}`;
  return { key, keyHash: hashApiToken(key), keyPrefix: key.slice(0, 12) };
}

/** What lets one visitor back into their own conversation, and only there. */
export function newVisitorToken(): { token: string; tokenHash: string } {
  const token = secret();
  return { token, tokenHash: hashApiToken(token) };
}

/** The hash to look up, or null when the text cannot be one of our keys. */
export const websiteKeyHash = (key: string | null): string | null =>
  key && KEY.test(key) ? hashApiToken(key) : null;

export const visitorTokenHash = (token: string | null): string | null =>
  token && TOKEN.test(token) ? hashApiToken(token) : null;

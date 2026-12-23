import 'server-only';
import { createHmac } from 'node:crypto';

/** `X-Podo-Signature` value: `t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<rawBody>")>`. */
export function buildSignature(secret: string, rawBody: string, now = Date.now()): string {
  const t = Math.floor(now / 1000).toString();
  const v1 = createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex');
  return `t=${t},v1=${v1}`;
}

import 'server-only';

function isLoopback(ip: string): boolean {
  return ip === '::1' || ip.replace(/^::ffff:/i, '').startsWith('127.');
}

/**
 * Address of the visitor. Each proxy adds the address it was called from at the END of
 * x-forwarded-for, so only the last entry comes from our own proxy; earlier ones are whatever the
 * caller sent. Loopback entries are a proxy on this server and are skipped. Null when unknown.
 */
export function clientIp(headers: Headers): string | null {
  const hops = (headers.get('x-forwarded-for') ?? '').split(',').map((hop) => hop.trim());
  return hops.filter((hop) => hop && !isLoopback(hop)).at(-1) ?? null;
}

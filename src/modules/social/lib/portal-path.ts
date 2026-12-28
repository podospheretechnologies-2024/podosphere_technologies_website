/** Request header with the portal address that was asked for. Only `proxy.ts` sets it. */
export const PORTAL_PATH_HEADER = 'x-podo-portal-path';

const HERE = 'http://portal.invalid';

/**
 * An address from outside (`?next=`) as a path inside the client portal, or null. What comes back
 * is the parsed address, never the text itself: browsers read "/portal/..//evil" and "/\evil"
 * as other places than they seem to be.
 */
export function safePortalPath(value: unknown): string | null {
  if (typeof value !== 'string' || !value.startsWith('/portal')) return null;
  let url: URL;
  try {
    url = new URL(value, HERE);
  } catch {
    return null;
  }
  const { origin, pathname, search } = url;
  if (origin !== HERE || !(pathname === '/portal' || pathname.startsWith('/portal/'))) return null;
  return `${pathname}${search}`;
}

/** The client side of the login page, which goes on to `path` after the login. */
export function portalLoginHref(path?: string | null): string {
  return `/login?next=${encodeURIComponent(safePortalPath(path) ?? '/portal')}`;
}

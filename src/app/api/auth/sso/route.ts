import { cookies } from 'next/headers';
import { NextResponse, type NextRequest } from 'next/server';
import { createSession } from '@/modules/auth/server/session';
import { ssoService } from '@/modules/social/server/ops-portal/sso.service';
import { getServerEnv } from '@/shared/lib/env';
import { CLIENT_SCOPE_COOKIE } from '@/shared/server/client-scope';

/*
 * Following the link only asks "sign in as ...?"; the sign-in happens on the form's POST. A link
 * alone therefore cannot put someone into another account, and link previewers cannot use it up.
 */

/** Redirect against APP_URL: behind a proxy the request URL may be an internal address. */
function go(path: string): NextResponse {
  // 303: the browser must follow with GET, also after the POST.
  const response = NextResponse.redirect(new URL(path, getServerEnv().APP_URL), 303);
  response.headers.set('Cache-Control', 'no-store');
  response.headers.set('Referrer-Policy', 'no-referrer');
  return response;
}

const failed = () => go('/login?error=sso');

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

function confirmPage(token: string, user: { name: string; email: string }): Response {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Sign in to Podo Social</title>
<style>
body{font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;padding:1rem;box-sizing:border-box}
main{max-width:24rem;text-align:center}
button{font:inherit;padding:.6rem 2rem;border:0;border-radius:.5rem;background:#111827;color:#fff;cursor:pointer}
</style>
</head>
<body>
<main>
<h1>Sign in to Podo Social</h1>
<p>Sign in to Podo Social as <strong>${escapeHtml(user.name)}</strong> (${escapeHtml(user.email)})</p>
<form method="post" action="/api/auth/sso">
<input type="hidden" name="token" value="${escapeHtml(token)}">
<button type="submit">Continue</button>
</form>
</main>
</body>
</html>`;
  return new Response(html, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      // Not "no-referrer": that would also blank the Origin header the POST is checked by.
      'Referrer-Policy': 'same-origin',
      'Content-Security-Policy':
        "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
      'X-Frame-Options': 'DENY',
    },
  });
}

/** True only for a form posted from our own page. */
function isSameOrigin(request: NextRequest): boolean {
  const site = request.headers.get('sec-fetch-site');
  if (site) return site === 'same-origin';
  return request.headers.get('origin') === new URL(getServerEnv().APP_URL).origin;
}

function report(error: unknown): Response {
  console.error('[ops-portal] sign-in failed', error instanceof Error ? error.message : error);
  return failed();
}

export async function GET(request: NextRequest) {
  try {
    const token = request.nextUrl.searchParams.get('token') ?? '';
    const user = await ssoService.peek(token);
    return user ? confirmPage(token, user) : failed();
  } catch (error) {
    return report(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    // Checked before the token is touched, so a forged cross-site post cannot burn it either.
    if (!isSameOrigin(request)) return failed();
    const token = (await request.formData()).get('token');
    const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null;
    const login = typeof token === 'string' ? await ssoService.consume(token, ip) : null;
    if (!login) return failed();

    await createSession(login.userId, login.organizationId);
    const cookieStore = await cookies();
    cookieStore.delete('podo_impersonate');
    if (login.customerId) {
      cookieStore.set(CLIENT_SCOPE_COOKIE, login.customerId, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/',
        maxAge: 60 * 60 * 24 * 30,
      });
    } else {
      cookieStore.delete(CLIENT_SCOPE_COOKIE);
    }
    return go('/dashboard/social');
  } catch (error) {
    return report(error);
  }
}

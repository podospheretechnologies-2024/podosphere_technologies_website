import { NextResponse, type NextRequest } from 'next/server';
import { opsLinkService } from '@/modules/ops-link/server/ops-link.service';
import { createSession } from '@/modules/auth/server/session';
import { getServerEnv } from '@/shared/lib/env';
import { HttpError } from '@/shared/server/http-error';

/**
 * One-click login from the Operations Portal ("Open Podo Social").
 * The portal backend signs a 60-second, single-use token; the browser brings it here
 * as a form POST (preferred, keeps it out of logs) or as `?token=`.
 */
function safeNext(raw: string | null): string {
  if (raw && raw.startsWith('/dashboard') && !raw.startsWith('//')) return raw;
  return '/dashboard';
}

async function handle(token: string | null, next: string | null): Promise<Response> {
  const base = getServerEnv().APP_URL;
  try {
    if (!token) throw new HttpError(400, 'Missing sign-in token');
    const user = await opsLinkService.ssoLogin(token);
    await createSession(user.id, user.organizationId);
    return NextResponse.redirect(new URL(safeNext(next), base), 303);
  } catch (error) {
    const message = error instanceof HttpError ? error.message : 'Could not sign you in from the portal';
    if (!(error instanceof HttpError)) console.error(error);
    const url = new URL('/login', base);
    url.searchParams.set('error', message);
    return NextResponse.redirect(url, 303);
  }
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  return handle(params.get('token'), params.get('next'));
}

export async function POST(request: NextRequest) {
  const form = await request.formData().catch(() => null);
  const token = form?.get('token');
  const next = form?.get('next');
  return handle(typeof token === 'string' ? token : null, typeof next === 'string' ? next : null);
}

import { NextResponse } from 'next/server';
import { WAITING_POSTS_PATH } from '@/modules/social/lib/approval-reminder';
import { approvalService } from '@/modules/social/server/approvals/approval.service';
import { getPortalSessionOrNull, setPortalSessionCookie } from '@/shared/server/portal-session';

// 303, so the browser follows a form POST with a GET.
function redirectTo(path: string, req: Request) {
  return NextResponse.redirect(new URL(path, process.env.APP_URL || req.url), 303);
}

// The address in the magic link. It only opens the confirm page: mail scanners fetch every link
// in a message, and redeeming on GET would use up the one-time link before the client clicks it.
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const token = searchParams.get('token');
  if (!token) return new NextResponse('Missing token', { status: 400 });
  const open = searchParams.get('open') === 'calendar' ? '&open=calendar' : '';
  return redirectTo(`/approver/verify?token=${encodeURIComponent(token)}${open}`, req);
}

// Redeems a one-time magic link and exchanges it for a short, renewable portal session.
// The link itself is never stored as the session: it is consumed here (single use) and a
// fresh 12h session token is minted instead (see approval.service.ts).
export async function POST(req: Request) {
  const form = await req.formData().catch(() => null);
  const token = form?.get('token');
  const home = form?.get('open') === 'calendar' ? WAITING_POSTS_PATH : '/portal';

  try {
    if (typeof token !== 'string' || !token) throw new Error('Missing token');
    const session = await approvalService.verifyApproverLink(token);
    const sessionToken = await approvalService.createPortalSession(session, '12h');
    await setPortalSessionCookie(sessionToken, '12h');
    return redirectTo(session.mustChangePassword ? '/approver/change-password' : home, req);
  } catch {
    // The same link opened again while still signed in from the first time.
    if (await getPortalSessionOrNull()) return redirectTo(home, req);
    return redirectTo('/approver/verify', req);
  }
}

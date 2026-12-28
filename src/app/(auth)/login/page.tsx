import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { LoginTabs } from '@/modules/auth/components/login-tabs';
import { safePortalPath } from '@/modules/social/lib/portal-path';
import { getPortalSessionOrNull } from '@/shared/server/portal-session';

export const metadata: Metadata = { title: 'Log in' };

export default async function LoginPage(props: {
  searchParams: Promise<{ next?: string | string[]; error?: string | string[] }>;
}) {
  const { next, error } = await props.searchParams;
  // An error has to be read here, and the portal sends clients back with one. With another `next`
  // it is the team that wants to log in, in a browser where a client is signed in as well.
  const portalPath = next === undefined ? '/portal' : safePortalPath(next);
  if (!error && portalPath) {
    const session = await getPortalSessionOrNull();
    // Not after "Login as client": that is a member of the team.
    if (session && !session.agencyPreview) redirect(portalPath);
  }

  return (
    <Suspense fallback={<p className="text-muted-foreground text-sm">Loading…</p>}>
      <LoginTabs />
    </Suspense>
  );
}

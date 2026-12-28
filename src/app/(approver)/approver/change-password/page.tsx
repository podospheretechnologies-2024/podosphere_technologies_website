import { headers } from 'next/headers';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ChangePortalPasswordForm } from '@/modules/auth/components/change-portal-password-form';
import { BrandedPortalShell } from '@/modules/social/components/shell/branded-portal-shell';
import { portalLoginHref } from '@/modules/social/lib/portal-path';
import { portalAuthService } from '@/modules/social/server/portal/portal-auth.service';
import { prisma } from '@/shared/lib/prisma';
import { brandingFromOrg, resolveOrgBranding } from '@/shared/server/org-branding';
import { getPortalSessionOrNull } from '@/shared/server/portal-session';

export const metadata = { title: 'Password | Client Portal' };

export default async function ChangePortalPasswordPage() {
  const session = await getPortalSessionOrNull();
  const headerStore = await headers();
  const hostSlug = headerStore.get('x-podo-org-slug');
  const customDomain = headerStore.get('x-podo-custom-domain');

  if (!session) {
    redirect(portalLoginHref());
  }

  // A temporary password has to be replaced before the portal opens, so there is no way back.
  const first = session.mustChangePassword && !session.agencyPreview;
  const [organization, hasPassword] = await Promise.all([
    prisma.organization.findUnique({
      where: { id: session.organizationId },
      select: { name: true, slug: true, logoUrl: true, primaryColor: true, portalTitle: true },
    }),
    portalAuthService.hasPassword(session),
  ]);
  const branding = organization
    ? brandingFromOrg(organization)
    : ((await resolveOrgBranding({ slug: hostSlug, customDomain })) ??
      brandingFromOrg({ name: 'Client Portal', slug: 'portal' }));

  return (
    <BrandedPortalShell branding={branding}>
      <div className="mx-auto max-w-md rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
        <h1 className="text-xl font-semibold text-gray-900">
          {first ? 'Set your own password' : 'Change your password'}
        </h1>
        {session.agencyPreview ? (
          <p className="mt-1 text-sm text-gray-500">
            You are viewing the portal as the client. Only they can change their password.
          </p>
        ) : first ? (
          <>
            <p className="mt-1 mb-6 text-sm text-gray-500">
              Your agency gave you a temporary password. Choose a new one before opening the portal.
            </p>
            <ChangePortalPasswordForm requireCurrent={false} />
          </>
        ) : hasPassword ? (
          <>
            <p className="mt-1 mb-6 text-sm text-gray-500">
              Enter the password you use now, then choose a new one.
            </p>
            <ChangePortalPasswordForm requireCurrent />
          </>
        ) : (
          <p className="mt-1 text-sm text-gray-500">
            You sign in with a link from your agency, so you have no password yet. Ask them to send
            you a link to set one.
          </p>
        )}
        {first ? null : (
          <Link
            href="/portal"
            className="mt-6 inline-flex min-h-8 items-center text-sm font-medium text-gray-900 underline underline-offset-2"
          >
            Back to the portal
          </Link>
        )}
      </div>
    </BrandedPortalShell>
  );
}

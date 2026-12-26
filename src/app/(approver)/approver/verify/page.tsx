import { headers } from 'next/headers';
import { BrandedPortalShell } from '@/modules/social/components/shell/branded-portal-shell';
import { Button } from '@/shared/components/ui/button';
import { brandingFromOrg, resolveOrgBranding } from '@/shared/server/org-branding';

export const metadata = { title: 'Open your portal | Client Portal', robots: { index: false } };

/** Confirm step of the magic link. Without a token the link was already used or has expired. */
export default async function VerifyMagicLinkPage(props: {
  searchParams: Promise<{ token?: string | string[]; open?: string | string[] }>;
}) {
  const { token, open } = await props.searchParams;
  const headerStore = await headers();
  const branding =
    (await resolveOrgBranding({
      slug: headerStore.get('x-podo-org-slug'),
      customDomain: headerStore.get('x-podo-custom-domain'),
    })) ?? brandingFromOrg({ name: 'Client Portal', slug: 'portal' });

  return (
    <BrandedPortalShell branding={branding}>
      <div className="mx-auto max-w-md rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
        {typeof token === 'string' && token ? (
          <>
            <h1 className="text-xl font-semibold text-gray-900">Open your client portal</h1>
            <p className="mt-1 mb-6 text-sm text-gray-500">
              Review and approve the posts your agency prepared for you.
            </p>
            <form method="post" action="/api/approver/verify">
              <input type="hidden" name="token" value={token} />
              {open === 'calendar' ? <input type="hidden" name="open" value="calendar" /> : null}
              <Button type="submit">Open portal</Button>
            </form>
          </>
        ) : (
          <>
            <h1 className="text-xl font-semibold text-gray-900">This link no longer works</h1>
            <p className="mt-1 text-sm text-gray-500">
              It was already used or has expired. Ask your agency for a new link.
            </p>
          </>
        )}
      </div>
    </BrandedPortalShell>
  );
}

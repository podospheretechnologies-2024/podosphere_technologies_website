import { Eye } from 'lucide-react';
import type { ReactNode } from 'react';
import { SignedOutNotice } from '@/modules/social/components/portal/signed-out-notice';
import { getPortalSessionOrNull } from '@/shared/server/portal-session';

export const metadata = { title: 'Client Portal | Podo Social' };

/** Auth and shell live on each page via `requirePortalPage`; here is what every page has. */
export default async function PortalRouteLayout({ children }: { children: ReactNode }) {
  const session = await getPortalSessionOrNull();
  return (
    <>
      {session?.agencyPreview && (
        <div className="theme-social theme-social-light">
          <p
            role="note"
            className="border-warning/50 bg-warning/10 flex items-center justify-center gap-2 border-b px-4 py-2 text-sm font-medium"
          >
            <Eye aria-hidden className="size-4 shrink-0" />
            Team preview: you see the portal as the client does. Look around, but answers, notes and
            requests have to come from the client.
          </p>
        </div>
      )}
      {children}
      <SignedOutNotice />
    </>
  );
}

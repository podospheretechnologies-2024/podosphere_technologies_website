import { headers } from 'next/headers';
import { PortalChannelsPanel } from '@/modules/social/components/portal/portal-channels-panel';
import { PortalShell } from '@/modules/social/components/shell/portal-shell';
import { portalConnectErrorText } from '@/modules/social/config/portal-connect';
import { integrationService } from '@/modules/social/server/integrations/integration.service';
import { requirePortalPage } from '@/modules/social/server/portal/portal-page';
import { isAppHost } from '@/shared/server/org-branding';
import { getPortalSessionOrNull } from '@/shared/server/portal-session';

export default async function PortalChannelsPage(props: {
  searchParams: Promise<{ connected?: string; error?: string; pickPages?: string }>;
}) {
  const searchParams = await props.searchParams;
  const ctx = await requirePortalPage('channels');
  const session = searchParams.pickPages ? await getPortalSessionOrNull() : null;
  const pagesToPick = session
    ? await integrationService.listPortalPages(session, searchParams.pickPages)
    : [];
  // The accounts wait 15 minutes for the client's choice.
  const tooLate = session && pagesToPick.length === 0;
  return (
    <PortalShell branding={ctx.branding} nav={ctx.nav} clientName={ctx.clientName}>
      <PortalChannelsPanel
        organizationId={ctx.organizationId}
        customerId={ctx.customerId}
        connected={Boolean(searchParams.connected)}
        connectError={portalConnectErrorText(tooLate ? 'expired' : searchParams.error)}
        pagesToPick={pagesToPick}
        pickProvider={searchParams.pickPages}
        canAct={ctx.canAct('channels')}
        canConnectNew={ctx.canConnectNew}
        connectWorksHere={isAppHost((await headers()).get('host'))}
      />
    </PortalShell>
  );
}

import { PortalChatPanel } from '@/modules/social/components/portal/portal-chat-panel';
import { PortalShell } from '@/modules/social/components/shell/portal-shell';
import { requirePortalPage } from '@/modules/social/server/portal/portal-page';

export default async function PortalChatPage() {
  const ctx = await requirePortalPage('chat');
  return (
    <PortalShell branding={ctx.branding} nav={ctx.nav} clientName={ctx.clientName}>
      <PortalChatPanel agencyName={ctx.branding.name} canAct={ctx.canAct('chat')} />
    </PortalShell>
  );
}

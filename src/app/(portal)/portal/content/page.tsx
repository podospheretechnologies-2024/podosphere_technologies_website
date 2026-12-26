import { PortalContentPanel } from '@/modules/social/components/portal/portal-content-panel';
import { PortalShell } from '@/modules/social/components/shell/portal-shell';
import { WAITING_POSTS_PATH } from '@/modules/social/lib/approval-reminder';
import { requirePortalPage } from '@/modules/social/server/portal/portal-page';

export default async function PortalContentPage(props: {
  searchParams: Promise<{ month?: string; show?: string }>;
}) {
  const searchParams = await props.searchParams;
  const showWaiting = searchParams.show === 'waiting';
  const ctx = await requirePortalPage('content', showWaiting ? WAITING_POSTS_PATH : undefined);
  return (
    <PortalShell branding={ctx.branding} nav={ctx.nav} clientName={ctx.clientName}>
      <PortalContentPanel
        session={{
          approverId: ctx.approverId,
          organizationId: ctx.organizationId,
          customerId: ctx.customerId,
          mustChangePassword: false,
        }}
        month={searchParams.month}
        showWaiting={showWaiting}
        canAct={ctx.canAct('content')}
      />
    </PortalShell>
  );
}

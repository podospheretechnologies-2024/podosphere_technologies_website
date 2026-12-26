import { PortalControl } from '@/modules/social/components/clients/portal-control';
import { PortalRequestsAgency } from '@/modules/social/components/clients/portal-requests-agency';

/** Agency: what one client sees and can do in their portal. Access is checked by the APIs it calls. */
export default async function ClientPortalControlPage(props: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await props.params;
  return (
    <div className="space-y-6">
      <PortalControl clientId={id} />
      <div className="mx-auto max-w-5xl">
        <PortalRequestsAgency clientId={id} active />
      </div>
    </div>
  );
}

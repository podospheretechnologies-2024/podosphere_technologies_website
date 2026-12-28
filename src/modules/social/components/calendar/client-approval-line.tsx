'use client';

import useSWR from 'swr';
import { fetcher } from '@/shared/lib/fetcher';
import type { ClientApprovalSettings } from '../../types/client';

/** Does this client approve posts, and can anyone there do it? Only text: the switch is an admin's. */
export function ClientApprovalLine({
  clientId,
  clientName,
}: {
  clientId: string;
  clientName: string;
}) {
  const { data } = useSWR<ClientApprovalSettings>(
    `/api/social/clients/${clientId}/client-approval`,
    fetcher
  );
  return data ? <ClientApprovalText settings={data} clientName={clientName} /> : null;
}

export function ClientApprovalText({
  settings,
  clientName,
}: {
  settings: Pick<ClientApprovalSettings, 'since' | 'activeLogins'>;
  clientName: string;
}) {
  const hasLogin = settings.activeLogins > 0;
  return (
    <p className="text-muted-foreground text-sm">
      {settings.since ? (
        <>
          <span className="text-foreground font-medium">Client approval is on.</span> New posts go
          out only after {clientName} says yes.
        </>
      ) : (
        <>
          <span className="text-foreground font-medium">Client approval is off.</span> Your team’s
          own yes schedules a post for {clientName}.
        </>
      )}{' '}
      {hasLogin ? (
        <>The client has an active portal login.</>
      ) : (
        <span className="text-warning font-medium">
          The client has no active portal login, so nobody there can look at posts. Add one in
          Clients, Portal access, or ask an admin.
        </span>
      )}
    </p>
  );
}

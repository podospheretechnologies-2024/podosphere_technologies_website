'use client';

import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { SegmentedControl } from '@/shared/components/ui/segmented-control';
import { AuthForm } from './auth-form';
import { ClientLoginForm } from './client-login-form';

type LoginTab = 'workspace' | 'client';

export function LoginTabs() {
  const searchParams = useSearchParams();
  const problem = searchParams.get('error');
  const portalOff = problem === 'portal-off';
  const next = searchParams.get('next');
  // From a link to the portal, so this is a client.
  const portalPath = next?.startsWith('/portal/') ? next : undefined;
  const [tab, setTab] = useState<LoginTab>(portalOff || portalPath ? 'client' : 'workspace');

  return (
    <div className="space-y-6">
      {problem === 'sso' ? (
        <p role="alert" className="text-danger text-sm">
          That sign-in link has expired or was already used. Open Podo Social from the Operations
          portal again, or log in below.
        </p>
      ) : null}

      {portalOff ? (
        <p role="alert" className="text-danger text-sm">
          Your login works, but your agency has not opened any page of the portal for you yet. Ask
          them to switch on the pages you need.
        </p>
      ) : null}

      <SegmentedControl
        label="Login type"
        options={[
          { value: 'workspace', label: 'Workspace' },
          { value: 'client', label: 'Client login' },
        ]}
        value={tab}
        onChange={setTab}
      />

      {tab === 'workspace' ? (
        <>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Welcome back</h1>
            <p className="text-muted-foreground mt-1 text-sm">Log in to your Podo Social workspace.</p>
          </div>
          <AuthForm mode="login" />
        </>
      ) : (
        <>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Client portal</h1>
            <p className="text-muted-foreground mt-1 text-sm">
              Log in with the email and password your agency gave you.
            </p>
          </div>
          <ClientLoginForm next={portalPath} />
        </>
      )}
    </div>
  );
}

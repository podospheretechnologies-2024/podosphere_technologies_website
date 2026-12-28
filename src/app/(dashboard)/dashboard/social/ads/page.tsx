import type { Metadata } from 'next';
import { AdsAccountEvents } from '@/modules/social/components/ads/ads-account-events';
import { AdsDashboard } from '@/modules/social/components/ads/ads-dashboard';

export const metadata: Metadata = {
  title: 'Ads',
};

// AdsDashboard shows a notice when the user may not see the ads of the client on screen; the ads
// API checks the same right on every request.
export default function AdsPage() {
  return (
    <>
      <AdsDashboard />
      <AdsAccountEvents />
    </>
  );
}

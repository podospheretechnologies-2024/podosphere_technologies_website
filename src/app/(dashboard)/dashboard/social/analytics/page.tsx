import type { Metadata } from 'next';
import { AnalyticsPanel } from '@/modules/social/components/analytics/analytics-panel';

import { AudiencePanel } from '@/modules/social/components/analytics/audience-panel';

export const metadata: Metadata = {
  title: 'Instagram & Facebook',
};

export default async function AnalyticsPage(props: { searchParams: Promise<{ tab?: string }> }) {
  const searchParams = await props.searchParams;
  const tab = searchParams.tab || 'publishing';

  return (
    <div className="space-y-6">
      <div className="flex gap-6 border-border border-b">
        <a 
          href="/dashboard/social/analytics?tab=publishing"
          className={`pb-3 font-medium text-sm transition-colors border-b-2 ${
            tab === 'publishing' ? 'border-foreground text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'
          }`}
        >
          Publishing Performance
        </a>
        <a 
          href="/dashboard/social/analytics?tab=audience"
          className={`pb-3 font-medium text-sm transition-colors border-b-2 ${
            tab === 'audience' ? 'border-foreground text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'
          }`}
        >
          Audience & Competitors
        </a>
      </div>

      {tab === 'publishing' ? <AnalyticsPanel /> : <AudiencePanel />}
    </div>
  );
}

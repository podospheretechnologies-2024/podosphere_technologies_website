import type { Metadata } from 'next';
import { InsightsPage } from '@/modules/social/components/insights/insights-page';
import { PageHeader } from '@/shared/components/ui/page-header';

export const metadata: Metadata = { title: 'All insights' };

export default function SocialInsightsPage() {
  return (
    <div>
      <PageHeader
        title="All insights"
        description="Ads, Instagram and Facebook, Shopify, website and blogs in one place. Pick a client at the top for its full numbers."
      />
      <InsightsPage />
    </div>
  );
}

import type { Metadata } from 'next';
import { TrendsPage } from '@/modules/social/components/trends/trends-page';
import { PageHeader } from '@/shared/components/ui/page-header';

export const metadata: Metadata = { title: 'Trends' };

export default function SocialTrendsPage() {
  return (
    <div>
      <PageHeader
        title="Trends"
        description="Topics that are rising now for one client. Turn one into a draft post."
      />
      <TrendsPage />
    </div>
  );
}

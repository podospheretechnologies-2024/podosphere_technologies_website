import type { Metadata } from 'next';
import { ResearchPage } from '@/modules/social/components/research/research-page';
import { PageHeader } from '@/shared/components/ui/page-header';

export const metadata: Metadata = { title: 'Research' };

export default function SocialResearchPage() {
  return (
    <div>
      <PageHeader
        title="Research"
        description="Give the client’s data, add competitors and reels, then get a report and ideas for the calendar. Nothing is posted by itself."
      />
      <ResearchPage />
    </div>
  );
}

import type { Metadata } from 'next';
import { AiTeamPage } from '@/modules/social/components/ai-team/ai-team-page';
import { PageHeader } from '@/shared/components/ui/page-header';

export const metadata: Metadata = { title: 'AI team' };

export default function SocialAiTeamPage() {
  return (
    <div>
      <PageHeader
        title="AI team"
        description="Five AI roles prepare a client’s month. You decide at every step. Nothing is posted or sent by itself."
      />
      <AiTeamPage />
    </div>
  );
}

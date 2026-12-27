import type { Metadata } from 'next';
import { AiProviderSettings } from '@/modules/social/components/ai/ai-provider-settings';
import { AiStudio } from '@/modules/social/components/ai/ai-studio';
import { BrandKitEditor } from '@/modules/social/components/ai/brand-kit-editor';
import { PerClient } from '@/modules/social/components/shell/per-client';
import { ContentStudio } from '@/modules/social/components/ai/content-studio';
import { CopilotPanel } from '@/modules/social/components/ai/copilot-panel';
import { PostSuggestionsCard } from '@/modules/social/components/ai/post-suggestions-card';
import { WeeklyPlanButton } from '@/modules/social/components/ai/weekly-plan-button';
import { WritingRulesCard } from '@/modules/social/components/ai/writing-rules-card';
import { getAccess } from '@/shared/server/access';

export const metadata: Metadata = {
  title: 'AI assistant',
};

export default async function AiStudioPage() {
  // Provider + API key config is an agency-admin action, so only OWNER/ADMIN see the panel.
  const access = await getAccess().catch(() => null);
  const canManageProviders = access?.role === 'OWNER' || access?.role === 'ADMIN';

  return (
    <div className="space-y-5">
      <BrandKitEditor />
      <WritingRulesCard />
      {canManageProviders && (
        <PerClient>
          <AiProviderSettings />
        </PerClient>
      )}
      <WeeklyPlanButton />
      <PostSuggestionsCard />
      <ContentStudio />
      <CopilotPanel />
      <AiStudio />
    </div>
  );
}

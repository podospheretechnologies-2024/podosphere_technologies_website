'use client';

import { useState } from 'react';
import { UNASSIGNED_CLIENT_SCOPE } from '@/shared/config/client-scope';
import { Button } from '@/shared/components/ui/button';
import { EmptyState } from '@/shared/components/ui/empty-state';
import { SegmentedControl } from '@/shared/components/ui/segmented-control';
import { cn } from '@/shared/lib/cn';
import type { AiTeamRole } from '../../config/ai-team';
import { useAiTeam } from '../../hooks/use-ai-team';
import { useClientScope } from '../../hooks/use-client-scope';
import { errorText, keyOwner, matchesFilter, usd, type PostFilter } from '../../lib/ai-team.client';
import { campaignMonthLabel } from '../../lib/campaign-themes.client';
import { Empty } from '../growth/growth-ui';
import { useWorkspaceRole } from '../shell/workspace-role-context';
import { ClientHelperSection } from './client-helper-section';
import { PlannerSection } from './planner-section';
import { PostPanel } from './post-panel';
import { PostsSection } from './posts-section';
import { PromptsPanel } from './prompts-panel';
import { ResearcherSection } from './researcher-section';
import { TeamStrip, WaitingPanel } from './team-strip';
import { goToSection, Problem, TeamSection } from './team-ui';
import { WorkFilePanel } from './work-file-panel';

export function AiTeamPage() {
  const { selectedClientId, clients } = useClientScope();
  const { role } = useWorkspaceRole();
  if (!selectedClientId || selectedClientId === UNASSIGNED_CLIENT_SCOPE) {
    return (
      <EmptyState
        title="Pick a client first"
        description="The AI team works for one client at a time. Choose one at the top of the page."
      />
    );
  }
  const rights = clients.find((client) => client.id === selectedClientId)?.rights;
  return (
    <ClientTeam
      // Another client starts with closed panels and empty fields.
      key={selectedClientId}
      clientId={selectedClientId}
      canDraft={role !== 'MEMBER' || Boolean(rights?.draft)}
    />
  );
}

function ClientTeam({ clientId, canDraft }: { clientId: string; canDraft: boolean }) {
  const [month, setMonth] = useState<string | null>(null);
  const [filter, setFilter] = useState<PostFilter>('all');
  const [openPost, setOpenPost] = useState<string | null>(null);
  const { data, error, mutate } = useAiTeam(clientId, month);
  const refresh = () => mutate();

  if (!data) {
    return error ? (
      <div className="flex flex-wrap items-center gap-3">
        <Problem>{errorText(error)}</Problem>
        <Button size="sm" variant="secondary" onClick={() => void mutate()}>
          Try again
        </Button>
      </div>
    ) : (
      <Empty>Loading the AI team…</Empty>
    );
  }

  const { client, posts } = data;
  /** The month before is still on screen. */
  const isLoadingMonth = month !== null && month !== data.month && !error;

  /** From a role card or the waiting list; the posts are shown the way that role needs them. */
  function openRole(role: AiTeamRole) {
    if (role === 'MAKER' || role === 'REVIEWER') {
      const wanted: PostFilter = role === 'MAKER' ? 'check' : 'mistakes';
      setFilter(posts.some((post) => matchesFilter(post, wanted)) ? wanted : 'all');
    }
    goToSection(role);
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <SegmentedControl
          label="Month"
          options={data.months.map((value) => ({ value, label: campaignMonthLabel(value) }))}
          value={month ?? data.month}
          onChange={setMonth}
        />
        <p role="status" className="text-muted-foreground text-sm sm:ml-auto">
          {isLoadingMonth
            ? `Loading ${campaignMonthLabel(month)}…`
            : data.aiReady && `Used this month: ${usd(data.cost.monthUsd)}, on ${keyOwner(data)}`}
        </p>
      </div>
      {error && <Problem>Could not load the newest state. {errorText(error)}</Problem>}

      <div
        aria-busy={isLoadingMonth}
        inert={isLoadingMonth}
        className={cn('space-y-5', isLoadingMonth && 'opacity-60')}
      >
        <TeamStrip roles={data.roles} onOpen={openRole} />
        <WaitingPanel waiting={data.waiting} onOpen={openRole} />
        {(!data.aiReady || data.waitingForFile > 0) && (
          <WorkFilePanel
            clientId={clientId}
            aiReady={data.aiReady}
            waiting={data.waitingForFile}
            canDraft={canDraft}
            canChat={data.canChat}
            onChanged={refresh}
          />
        )}
        <TeamSection role="RESEARCHER" label="Researcher">
          <ResearcherSection
            clientId={clientId}
            overview={data}
            canDraft={canDraft}
            onChanged={refresh}
          />
        </TeamSection>
        <TeamSection role="PLANNER" label="Planner">
          <PlannerSection
            clientId={clientId}
            clientName={client.name}
            month={data.month}
            posts={posts}
            canDraft={canDraft}
            onChanged={refresh}
          />
        </TeamSection>
        <TeamSection role="MAKER" label="Maker and reviewer">
          <PostsSection
            // Ticks belong to the posts of one month.
            key={data.month}
            clientId={clientId}
            overview={data}
            canDraft={canDraft}
            filter={filter}
            onFilter={setFilter}
            onOpen={setOpenPost}
            onChanged={refresh}
          />
        </TeamSection>
        <TeamSection role="CLIENT_HELPER" label="Client helper">
          <ClientHelperSection
            clientId={clientId}
            overview={data}
            canDraft={canDraft}
            onChanged={refresh}
          />
        </TeamSection>
        <PromptsPanel clientId={clientId} />
      </div>

      {openPost && (
        <PostPanel
          key={openPost}
          clientId={clientId}
          group={openPost}
          timeZone={data.timeZone}
          aiKey={data}
          postUsd={data.cost.postUsd}
          canDraft={canDraft}
          onChanged={refresh}
          onClose={() => setOpenPost(null)}
        />
      )}
    </div>
  );
}

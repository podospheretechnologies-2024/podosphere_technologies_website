'use client';

import { CalendarRange } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { AI_TEAM_ROLE_INFO } from '../../config/ai-team';
import { SOCIAL_BASE_PATH } from '../../config/navigation';
import { useCampaignThemes } from '../../hooks/use-campaign-themes';
import { errorText, isMissing, plural } from '../../lib/ai-team.client';
import { campaignMonthLabel, campaignProgress } from '../../lib/campaign-themes.client';
import type { TeamPostItem } from '../../types/ai-team';
import { CampaignThemeDialog } from '../campaign/campaign-theme-dialog';
import { Empty, Panel } from '../growth/growth-ui';
import { Problem } from './team-ui';

interface PlannerSectionProps {
  clientId: string;
  clientName: string;
  month: string;
  posts: readonly TeamPostItem[];
  canDraft: boolean;
  onChanged: () => Promise<unknown>;
}

/** The theme of the month. The dialog is the one of the calendar, so both show the same plan. */
export function PlannerSection({
  clientId,
  clientName,
  month,
  posts,
  canDraft,
  onChanged,
}: PlannerSectionProps) {
  const [open, setOpen] = useState(false);
  const { data, error, mutate } = useCampaignThemes(canDraft ? clientId : null);
  const label = campaignMonthLabel(month);
  const theme = data?.months.find((item) => item.month === month)?.theme ?? null;
  const missing = posts.filter(isMissing).length;

  return (
    <Panel
      title="2. Planner"
      action={
        canDraft && (
          <Button
            size="sm"
            variant={theme?.chosen ? 'secondary' : 'primary'}
            disabled={!data}
            onClick={() => setOpen(true)}
          >
            <CalendarRange aria-hidden className="size-4" />
            {theme?.chosen ? 'Open the plan' : 'Plan the month'}
          </Button>
        )
      }
    >
      <p className="text-muted-foreground text-sm">{AI_TEAM_ROLE_INFO.PLANNER.does}</p>
      {canDraft && error && !data && <Problem>Could not load the plan. {errorText(error)}</Problem>}
      {canDraft && !data && !error && <Empty>Loading the plan…</Empty>}
      {!canDraft && (
        <Empty>The theme is shown to people who may make drafts for this client.</Empty>
      )}
      {data &&
        (theme?.chosen ? (
          <div className="border-border space-y-1 rounded-lg border p-3 text-sm">
            <p className="font-semibold break-words">{theme.chosen.title}</p>
            <p className="break-words">{theme.chosen.message}</p>
            <p className="text-muted-foreground text-xs">{campaignProgress(theme)}</p>
          </div>
        ) : (
          <Empty>
            {theme
              ? `Themes for ${label} are suggested. Choose one to go on.`
              : `No theme for ${label} yet. Choose one goal, and the planner fills the month with drafts.`}
          </Empty>
        ))}
      <p className="text-sm">
        {posts.length === 0
          ? `No posts in ${label} yet.`
          : `${plural(posts.length, 'post')} in ${label}${missing > 0 ? `, ${missing} still to make` : ''}. They are in the list below.`}{' '}
        <Link href={`${SOCIAL_BASE_PATH}/calendar`} className="text-primary hover:underline">
          Open the calendar
        </Link>
      </p>
      {open && data && (
        <CampaignThemeDialog
          open
          clientId={clientId}
          clientName={clientName}
          data={data}
          initialMonth={month}
          onChanged={(next) => {
            void mutate(next, { revalidate: false });
            void onChanged();
          }}
          onClose={() => {
            setOpen(false);
            void onChanged();
          }}
        />
      )}
    </Panel>
  );
}

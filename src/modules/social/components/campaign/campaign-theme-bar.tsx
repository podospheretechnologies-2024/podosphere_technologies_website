'use client';

import { Megaphone } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Button } from '@/shared/components/ui/button';
import { campaignMonthLabel, campaignProgress } from '../../lib/campaign-themes.client';
import { revalidatePosts } from '../../lib/posts.client';
import type { CampaignThemeItem, CampaignThemesResponse } from '../../types/campaign-theme';

interface CampaignThemeBarProps {
  data: CampaignThemesResponse;
  /** Tag the calendar is filtered by, if any. */
  shownTagId: string | null;
  onOpen: (month: string) => void;
  onShow: (theme: CampaignThemeItem) => void;
}

/** One line per theme in use, with how far its drafts are. */
export function CampaignThemeBar({ data, shownTagId, onOpen, onShow }: CampaignThemeBarProps) {
  const themes = data.months.flatMap(({ theme }) => (theme?.status === 'ACTIVE' ? [theme] : []));

  // New drafts show up in the calendar without a reload.
  const progress = themes.map(({ id, drafting }) => `${id}:${drafting.weeksDone}`).join();
  const lastProgress = useRef(progress);
  useEffect(() => {
    if (lastProgress.current === progress) return;
    lastProgress.current = progress;
    void revalidatePosts();
  }, [progress]);

  if (themes.length === 0) return null;
  return (
    <ul className="border-border bg-surface divide-border divide-y rounded-xl border">
      {themes.map((theme) => (
        <li key={theme.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">
          <Megaphone className="text-primary size-4 shrink-0" />
          <p className="min-w-0 flex-1 text-sm">
            <span className="font-medium">{theme.chosen?.title}</span>
            <span className="text-muted-foreground"> · {campaignMonthLabel(theme.month)} · </span>
            <span role="status">{campaignProgress(theme)}</span>
          </p>
          {theme.tagId && shownTagId !== theme.tagId && (
            <Button variant="secondary" size="sm" onClick={() => onShow(theme)}>
              Show only these
            </Button>
          )}
          <Button variant="ghost" size="sm" onClick={() => onOpen(theme.month)}>
            Open theme
          </Button>
        </li>
      ))}
    </ul>
  );
}

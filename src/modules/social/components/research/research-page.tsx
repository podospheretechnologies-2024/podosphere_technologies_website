'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { SegmentedControl } from '@/shared/components/ui/segmented-control';
import { SOCIAL_BASE_PATH } from '../../config/navigation';
import { parseResearchTab, RESEARCH_TABS, type ResearchTab } from '../../config/research';
import { AiTeamGate } from '../ai-team/ai-team-page';
import { CalendarTab } from './calendar-tab';
import { CompetitorsTab } from './competitors-tab';
import { DataTab } from './data-tab';
import { ReelsTab } from './reels-tab';
import { ReportTab } from './report-tab';

const OPTIONS = RESEARCH_TABS.map(({ id, label }) => ({ value: id, label }));

export interface ResearchTabProps {
  clientId: string;
  canDraft: boolean;
  /** Opens another tab, e.g. after a step is done. */
  onOpen: (tab: ResearchTab) => void;
}

const TABS: Record<ResearchTab, (props: ResearchTabProps) => React.ReactNode> = {
  data: DataTab,
  competitors: CompetitorsTab,
  reels: ReelsTab,
  report: ReportTab,
  calendar: CalendarTab,
};

export function ResearchPage() {
  return (
    <AiTeamGate pickText="Research is done for one client at a time. Choose one at the top of the page.">
      {(access) => <ResearchTabs {...access} />}
    </AiTeamGate>
  );
}

function ResearchTabs({ clientId, canDraft }: { clientId: string; canDraft: boolean }) {
  const router = useRouter();
  const tab = parseResearchTab(useSearchParams().get('tab'));
  const open = (next: ResearchTab) =>
    router.replace(`${SOCIAL_BASE_PATH}/research?tab=${next}`, { scroll: false });
  const Tab = TABS[tab];
  return (
    <div className="space-y-5">
      <SegmentedControl label="Step" options={OPTIONS} value={tab} onChange={open} />
      <Tab clientId={clientId} canDraft={canDraft} onOpen={open} />
    </div>
  );
}

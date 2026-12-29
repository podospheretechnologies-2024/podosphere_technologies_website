import useSWR from 'swr';
import { fetcher } from '@/shared/lib/fetcher';
import { isBusy } from '../lib/ai-team.client';
import { calendarUrl, reportUrl, researchCostUrl } from '../lib/research-report';
import type { CalendarOverview, ReportOverview, ResearchCost } from '../types/research';

/** Only while something is being made; else the page asks once and stays quiet. */
const WORKING_REFRESH_MS = 4000;

export function useReport(clientId: string) {
  return useSWR<ReportOverview>(reportUrl(clientId), fetcher, {
    refreshInterval: (data) => (isBusy(data?.job) ? WORKING_REFRESH_MS : 0),
  });
}

export function useCalendarPlan(clientId: string) {
  return useSWR<CalendarOverview>(calendarUrl(clientId), fetcher, {
    refreshInterval: (data) => (isBusy(data?.job) ? WORKING_REFRESH_MS : 0),
  });
}

/** Without an answer the press is still possible, so a failure is shown where the cost would be. */
export function useResearchCost(clientId: string) {
  return useSWR<ResearchCost>(researchCostUrl(clientId), fetcher, { revalidateOnFocus: false });
}

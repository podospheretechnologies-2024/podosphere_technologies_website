import useSWR from 'swr';
import { fetcher } from '@/shared/lib/fetcher';
import { competitorsUrl, researchDataUrl, sourceUrl } from '../lib/research-data.client';
import type {
  CompetitorCompare,
  ResearchDataOverview,
  ResearchSourceDetail,
} from '../types/research';

export function useResearchData(clientId: string) {
  return useSWR<ResearchDataOverview>(researchDataUrl(clientId), fetcher);
}

/** One source with all of its text. Not loaded again by itself: somebody may be typing in it. */
export function useResearchSource(clientId: string, id: string) {
  return useSWR<ResearchSourceDetail>(sourceUrl(clientId, id), fetcher, {
    revalidateOnFocus: false,
    revalidateOnReconnect: false,
    revalidateIfStale: true,
  });
}

export function useCompetitorCompare(clientId: string) {
  // Read once a day, so coming back to the tab needs no new answer.
  return useSWR<CompetitorCompare>(competitorsUrl(clientId), fetcher, { revalidateOnFocus: false });
}

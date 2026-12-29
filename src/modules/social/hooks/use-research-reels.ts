import useSWR from 'swr';
import { fetcher } from '@/shared/lib/fetcher';
import { isBusy } from '../lib/ai-team.client';
import { reelsUrl, reelUrl } from '../lib/research-reels.client';
import type { ReelOverview, ReelStudyDetail } from '../types/research';

/** Only while something is being made; else the page asks once and stays quiet. */
const WORKING_REFRESH_MS = 4000;

export function useReels(clientId: string) {
  return useSWR<ReelOverview>(reelsUrl(clientId), fetcher, {
    refreshInterval: (data) =>
      data?.studies.some((study) => isBusy(study.job)) ? WORKING_REFRESH_MS : 0,
  });
}

export function useReel(clientId: string, id: string) {
  return useSWR<ReelStudyDetail>(reelUrl(clientId, id), fetcher, {
    refreshInterval: (data) =>
      isBusy(data?.job) || isBusy(data?.version?.job) ? WORKING_REFRESH_MS : 0,
  });
}

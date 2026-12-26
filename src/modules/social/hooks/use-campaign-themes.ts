import useSWR from 'swr';
import { fetcher } from '@/shared/lib/fetcher';
import { campaignThemesUrl } from '../lib/campaign-themes.client';
import type { CampaignThemesResponse } from '../types/campaign-theme';

const DRAFTING_REFRESH_MS = 5000;

/** Themes of one client; asks again every few seconds while a month is being drafted. */
export function useCampaignThemes(clientId: string | null) {
  return useSWR<CampaignThemesResponse>(clientId ? campaignThemesUrl(clientId) : null, fetcher, {
    refreshInterval: (data) =>
      data?.months.some((month) => month.theme?.drafting.status === 'RUNNING')
        ? DRAFTING_REFRESH_MS
        : 0,
  });
}

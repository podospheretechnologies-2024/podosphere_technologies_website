import useSWR from 'swr';
import { fetcher } from '@/shared/lib/fetcher';
import { aiMediaUrl } from '../lib/ai-media.client';
import type { AiMediaOverview } from '../types/ai-media';

const POLL_MS = 4_000;

/** Asks again every few seconds only while something is being made. */
export function useAiMedia(clientId: string) {
  return useSWR<AiMediaOverview>(aiMediaUrl(clientId), fetcher, {
    refreshInterval: (data) =>
      data?.jobs.some((job) => job.status === 'queued' || job.status === 'running') ? POLL_MS : 0,
  });
}

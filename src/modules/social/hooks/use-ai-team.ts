import { useState } from 'react';
import useSWR from 'swr';
import { fetcher } from '@/shared/lib/fetcher';
import {
  aiTeamUrl,
  errorText,
  isBusy,
  isTeamBusy,
  postDetailUrl,
  teamSwitchUrl,
} from '../lib/ai-team.client';
import type { AiTeamOverview, AiTeamPrompt, AiTeamSwitch, TeamPostDetail } from '../types/ai-team';

/** Only while something is being made; else the page asks once and stays quiet. */
const WORKING_REFRESH_MS = 4000;

export function useTeamSwitch(clientId: string) {
  return useSWR<AiTeamSwitch>(teamSwitchUrl(clientId), fetcher);
}

/** `month` null = the one the server picks. */
export function useAiTeam(clientId: string, month: string | null) {
  return useSWR<AiTeamOverview>(aiTeamUrl(clientId, '', { month }), fetcher, {
    // Another month keeps the old one on screen until it is there.
    keepPreviousData: true,
    refreshInterval: (data) => (data && isTeamBusy(data) ? WORKING_REFRESH_MS : 0),
  });
}

export function useTeamPost(clientId: string, group: string) {
  return useSWR<TeamPostDetail>(postDetailUrl(clientId, group), fetcher, {
    refreshInterval: (data) =>
      isBusy(data?.made) || isBusy(data?.review) ? WORKING_REFRESH_MS : 0,
  });
}

export function useTeamPrompts(clientId: string, enabled: boolean) {
  return useSWR<AiTeamPrompt[]>(enabled ? aiTeamUrl(clientId, '/prompts') : null, fetcher, {
    revalidateOnFocus: false,
  });
}

/** One press at a time, with its error in words. `busy` is the name of the press that runs. */
export function useAction<Name extends string>() {
  const [busy, setBusy] = useState<Name | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(name: Name, work: () => Promise<unknown>): Promise<boolean> {
    setBusy(name);
    setError(null);
    try {
      await work();
      return true;
    } catch (workError) {
      setError(errorText(workError));
      return false;
    } finally {
      setBusy(null);
    }
  }

  return { busy, error, run, setError };
}

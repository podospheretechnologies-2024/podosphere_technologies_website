import { apiFetch } from '@/shared/lib/fetcher';
import { GUIDE_API_ROUTE } from '../config/guide';
import type { GuideAnswer, GuideLanguage } from '../types/guide';

/** The client is named in the address, so it is the one on screen in every open tab. */
export const guideUrl = (clientId: string) =>
  `${GUIDE_API_ROUTE}?${new URLSearchParams({ client: clientId })}`;

export function askGuide(
  clientId: string,
  body: { question: string; path: string; language: GuideLanguage }
): Promise<GuideAnswer> {
  return apiFetch<GuideAnswer>(guideUrl(clientId), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/** Short and honest: "$0.02", "$0.004". */
export function shortUsd(usd: number): string {
  if (usd < 0.001) return '$0.001';
  return `$${usd.toFixed(usd < 0.0095 ? 3 : 2)}`;
}

/**
 * What the guide shows on the page while its panel is closed: a stop of the tour, or the steps of an
 * answer the person went to. Kept as one short text, so that it lives through a page load.
 */
export type GuideTrail =
  { kind: 'tour'; step: number; nav: string } | { kind: 'steps'; id: string };

export function writeTrail(trail: GuideTrail | null): string {
  if (!trail) return '';
  return trail.kind === 'tour' ? `tour:${trail.step}:${trail.nav}` : `steps:${trail.id}`;
}

/** Anything unknown is no trail, also what an older version of the app left behind. */
export function readTrail(text: string): GuideTrail | null {
  const tour = /^tour:(\d{1,2}):([\w-]+)$/.exec(text);
  if (tour) return { kind: 'tour', step: Number(tour[1]), nav: tour[2] };
  const steps = /^steps:([\w-]+)$/.exec(text);
  return steps ? { kind: 'steps', id: steps[1] } : null;
}

/** Open dialogs in the order they were opened, so that the last one is in front. */
export function openOrder<T>(before: readonly T[], open: readonly T[]): T[] {
  return [
    ...before.filter((dialog) => open.includes(dialog)),
    ...open.filter((dialog) => !before.includes(dialog)),
  ];
}

/**
 * One text in the storage of the browser that several components follow. When the storage is
 * blocked, it lasts as long as the page.
 */
export function storedText(kind: 'localStorage' | 'sessionStorage', key: string) {
  let value: string | null = null;
  const followers = new Set<() => void>();
  return {
    get(): string {
      if (value === null) {
        try {
          value = window[kind].getItem(key) ?? '';
        } catch {
          value = '';
        }
      }
      return value;
    },
    set(next: string) {
      value = next;
      try {
        window[kind].setItem(key, next);
      } catch {
        // Kept in memory only.
      }
      followers.forEach((follow) => follow());
    },
    follow(notify: () => void) {
      followers.add(notify);
      return () => {
        followers.delete(notify);
      };
    },
  };
}

'use client';

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import useSWR from 'swr';
import { fetcher } from '@/shared/lib/fetcher';
import { useWorkspaceRole } from '../components/shell/workspace-role-context';
import { visibleGuideEntries } from '../config/guide';
import {
  guideUrl,
  openOrder,
  readTrail,
  storedText,
  writeTrail,
  type GuideTrail,
} from '../lib/guide.client';
import type { GuideLanguage, GuideStatus } from '../types/guide';
import { useCanViewAds } from './use-client-rights';

const languageStore = storedText('localStorage', 'podosphere-guide-language');
const trailStore = storedText('sessionStorage', 'podosphere-guide-trail');
const onServer = () => '';

/** English or Hinglish, remembered in this browser. */
export function useGuideLanguage(): [GuideLanguage, (language: GuideLanguage) => void] {
  const stored = useSyncExternalStore(languageStore.follow, languageStore.get, onServer);
  return [stored === 'hi' ? 'hi' : 'en', languageStore.set];
}

export const setGuideTrail = (trail: GuideTrail | null) => trailStore.set(writeTrail(trail));

/** The stop of the tour or the steps on the page, kept from page to page in this tab. */
export function useGuideTrail(): GuideTrail | null {
  const stored = useSyncExternalStore(trailStore.follow, trailStore.get, onServer);
  return useMemo(() => readTrail(stored), [stored]);
}

/** Key of the menu item the tour points at. */
export function useGuidePointer(): string | null {
  const trail = useGuideTrail();
  return trail?.kind === 'tour' ? trail.nav : null;
}

/** Entries of the pages this person may open. */
export function useGuideEntries() {
  const { role } = useWorkspaceRole();
  const canViewAds = useCanViewAds();
  return useMemo(() => visibleGuideEntries(role, canViewAds), [role, canViewAds]);
}

/** `clientId` null = no single client is picked, so there is nothing to ask. */
export function useGuideStatus(clientId: string | null) {
  return useSWR<GuideStatus>(clientId ? guideUrl(clientId) : null, fetcher, {
    revalidateOnFocus: false,
    shouldRetryOnError: false,
  });
}

/**
 * A place at the top of the dialog in front, or null when none is open. It takes room there instead
 * of lying over something, stays in view while the dialog scrolls, and takes no focus.
 */
export function useHostInDialog(): HTMLElement | null {
  const [host, setHost] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const place = document.createElement('div');
    place.dataset.guide = '';
    place.className =
      'border-border bg-surface text-foreground sticky top-0 z-20 max-h-[35dvh] overflow-y-auto border-b print:hidden';
    let order: HTMLDialogElement[] = [];
    function look() {
      order = openOrder(order, [
        ...document.querySelectorAll<HTMLDialogElement>('dialog[open]:not([data-guide])'),
      ]);
      const front = order.at(-1);
      if (!front) place.remove();
      else if (place.parentElement !== front) front.prepend(place);
      setHost(front ? place : null);
    }
    const observer = new MutationObserver(look);
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['open'],
    });
    look();
    return () => {
      observer.disconnect();
      place.remove();
    };
  }, []);
  return host;
}

const TEXT_FIELD =
  'textarea, select, [contenteditable="true"], input:not([type="checkbox"], [type="radio"], [type="button"], [type="submit"], [type="file"])';

/** True while a person writes somewhere on the page, so that the guide gets out of the way. */
export function useIsWriting(): boolean {
  const [isWriting, setIsWriting] = useState(false);
  useEffect(() => {
    const look = () => {
      const field = document.activeElement;
      setIsWriting(Boolean(field?.matches(TEXT_FIELD) && !field.closest('[data-guide]')));
    };
    // After the focus has moved on: between two fields it is on neither.
    const later = () => window.setTimeout(look);
    document.addEventListener('focusin', look);
    document.addEventListener('focusout', later);
    return () => {
      document.removeEventListener('focusin', look);
      document.removeEventListener('focusout', later);
    };
  }, []);
  return isWriting;
}

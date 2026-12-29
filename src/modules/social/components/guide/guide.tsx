'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useId, useRef, useState } from 'react';
import { cn } from '@/shared/lib/cn';
import { guidePageEntry, guideRight, guideTourStops } from '../../config/guide';
import { SOCIAL_BASE_PATH } from '../../config/navigation';
import { usePostRights } from '../../hooks/use-client-rights';
import { useClientScope } from '../../hooks/use-client-scope';
import {
  setGuideTrail,
  useGuideEntries,
  useGuideLanguage,
  useGuideTrail,
  useIsWriting,
} from '../../hooks/use-guide';
import { mayLeave } from '../../hooks/use-leave-warning';
import { GUIDE_LANG_TAG, GUIDE_WORDS } from '../../lib/guide-words';
import type { GuideEntry } from '../../types/guide';
import { Disha } from './disha';
import { StepsCard, TourCard } from './guide-card';
import { GuidePanel } from './guide-panel';

/** Pages with a box to write in at the bottom right of the screen: the button sits above it. */
const HAS_BOTTOM_BOX = /\/social\/(?:inbox|client-chat)$/;

interface GuideProps {
  /** The menu that slides in on a phone. */
  isMenuOpen: boolean;
  onMenu: (open: boolean) => void;
}

/**
 * Disha, the guide of the agency app: a round button on every page, a panel with answers, and a tour
 * through the menu. It only has links to pages. Never part of the client portal.
 */
export function Guide({ isMenuOpen, onMenu }: GuideProps) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [language, setLanguage] = useGuideLanguage();
  const trail = useGuideTrail();
  const entries = useGuideEntries();
  const isWriting = useIsWriting();
  const { clients, scopeKey } = useClientScope();
  const { canDraft, canPublish } = usePostRights();
  const [isOpen, setIsOpen] = useState(false);
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  /** The card went away by a press, so the focus goes back to the button. */
  const returnsFocus = useRef(false);

  const words = GUIDE_WORDS[language];
  const lang = GUIDE_LANG_TAG[language];
  const stops = guideTourStops(entries);
  const query = params.toString();
  const isHigh = HAS_BOTTOM_BOX.test(pathname);

  function noteOf(entry: GuideEntry): string | null {
    const right = guideRight(entry.id);
    if (!right || canPublish) return null;
    if (!canDraft) return words.needsDraft;
    return right === 'publish' ? words.needsPublish : null;
  }

  useEffect(() => {
    const box = dialog.current;
    if (!box) return;
    if (isOpen && !box.open) {
      box.showModal();
      // With a mouse people type at once; on a phone the keyboard would cover the panel.
      const canType = window.matchMedia('(hover: hover) and (min-width: 48rem)').matches;
      box.querySelector<HTMLElement>(canType ? 'input' : '[data-guide-focus]')?.focus();
    } else if (!isOpen && box.open) {
      box.close();
    }
  }, [isOpen]);

  useEffect(() => {
    if (trail || !returnsFocus.current) return;
    returnsFocus.current = false;
    button.current?.focus({ preventScroll: true });
  }, [trail]);

  function closeCard() {
    returnsFocus.current = true;
    if (isMenuOpen) onMenu(false);
    setGuideTrail(null);
  }

  /** False when the person stays to save what they typed. */
  function goToStop(step: number): boolean {
    const stop = stops[step];
    if (!stop || !mayLeave()) return false;
    if (isMenuOpen) onMenu(false);
    setGuideTrail({ kind: 'tour', step, nav: stop.nav });
    router.push(stop.href);
    return true;
  }

  /** At once: nothing on the page takes the focus while the panel is open. */
  function closePanel() {
    dialog.current?.close();
    setIsOpen(false);
  }

  function goToEntry(entry: GuideEntry) {
    closePanel();
    // The Team page has its own layout without the guide.
    if (entry.href.startsWith(SOCIAL_BASE_PATH)) setGuideTrail({ kind: 'steps', id: entry.id });
  }

  const tourStop = trail?.kind === 'tour' ? stops[trail.step] : undefined;
  const isTour = trail?.kind === 'tour' && tourStop?.nav === trail.nav;
  const pinned = trail?.kind === 'steps' ? entries.find((entry) => entry.id === trail.id) : null;
  const card = { language, lang, words, isHigh, isAside: isWriting, onClose: closeCard };

  return (
    <>
      {isTour ? (
        <TourCard
          {...card}
          stops={stops}
          step={trail.step}
          isMenuOpen={isMenuOpen}
          onMenu={onMenu}
          onStep={goToStop}
        />
      ) : pinned ? (
        <StepsCard key={pinned.id} {...card} entry={pinned} note={noteOf(pinned)} />
      ) : (
        <button
          ref={button}
          type="button"
          lang={lang}
          aria-haspopup="dialog"
          aria-expanded={isOpen}
          aria-label={words.open}
          title={words.open}
          onClick={() => setIsOpen(true)}
          className={cn(
            'border-border bg-surface focus-visible:outline-primary fixed right-4 z-30 flex size-14 items-center justify-center rounded-full border shadow-lg transition hover:shadow-xl focus-visible:outline-2 focus-visible:outline-offset-2 motion-safe:hover:-translate-y-0.5 print:hidden',
            isHigh ? 'bottom-44' : 'bottom-[max(1rem,env(safe-area-inset-bottom))]',
            isWriting && 'max-md:hidden'
          )}
        >
          <Disha className="size-11" />
        </button>
      )}

      <dialog
        ref={dialog}
        data-guide
        lang={lang}
        aria-labelledby={titleId}
        onClose={() => setIsOpen(false)}
        onClick={(event) => {
          if (event.target === event.currentTarget) closePanel();
        }}
        className="border-border bg-surface text-foreground mx-0 mt-auto mb-0 w-full max-w-none overflow-hidden rounded-t-2xl border p-0 shadow-2xl backdrop:bg-black/50 sm:mr-4 sm:mb-4 sm:ml-auto sm:w-[26rem] sm:rounded-2xl sm:backdrop:bg-black/20"
      >
        {isOpen && (
          <GuidePanel
            entries={entries}
            page={guidePageEntry(entries, pathname, params)}
            clientId={clients.some((client) => client.id === scopeKey) ? scopeKey : null}
            path={query ? `${pathname}?${query}` : pathname}
            language={language}
            words={words}
            titleId={titleId}
            noteOf={noteOf}
            onLanguage={setLanguage}
            onGo={goToEntry}
            onTour={() => {
              if (goToStop(0)) closePanel();
            }}
            onClose={closePanel}
          />
        )}
      </dialog>
    </>
  );
}

'use client';

import { X } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { Button } from '@/shared/components/ui/button';
import { cn } from '@/shared/lib/cn';
import { guideMenuPath, guidePlace } from '../../config/guide';
import type { GuideWords } from '../../lib/guide-words';
import type { GuideEntry, GuideLanguage } from '../../types/guide';
import { Disha } from './disha';
import { GuideSteps } from './guide-answer';

interface FrameProps {
  label: string;
  title: string;
  /** Another stop: the focus goes to its title, so that it is read out. */
  focusKey: string;
  lang: string;
  words: GuideWords;
  /** Above the menu of a phone, which the tour points into. */
  isOnTop?: boolean;
  /** Out of the way on a phone while somebody writes on the page. */
  isAside: boolean;
  onClose: () => void;
  children: ReactNode;
  buttons: ReactNode;
}

/** A small card over the page. The page stays usable. */
function Frame({
  label,
  title,
  focusKey,
  lang,
  words,
  isOnTop,
  isAside,
  onClose,
  children,
  buttons,
}: FrameProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), [focusKey]);
  return (
    <section
      aria-label={label}
      lang={lang}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onClose();
      }}
      className={cn(
        'border-border bg-surface text-foreground fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] flex max-h-[45dvh] flex-col rounded-2xl border shadow-2xl sm:right-4 sm:left-auto sm:max-h-[70dvh] sm:w-96 print:hidden',
        isOnTop ? 'z-[55]' : 'z-30',
        isAside && 'max-md:hidden'
      )}
    >
      <div className="flex items-center gap-2 py-1.5 pr-1.5 pl-3">
        <Disha mood="found" className="size-9" />
        <h2
          ref={heading}
          tabIndex={-1}
          className="min-w-0 flex-1 text-sm font-semibold break-words outline-none"
        >
          {title}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label={words.close}
          className="text-muted-foreground hover:bg-surface-muted hover:text-foreground flex size-10 shrink-0 items-center justify-center rounded-lg transition"
        >
          <X aria-hidden className="size-5" />
        </button>
      </div>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 pb-2 text-sm">{children}</div>
      <div className="flex flex-wrap items-center gap-2 px-3 pb-3">{buttons}</div>
    </section>
  );
}

interface CardProps {
  language: GuideLanguage;
  lang: string;
  words: GuideWords;
  isAside: boolean;
  onClose: () => void;
}

export interface TourCardProps extends CardProps {
  stops: readonly GuideEntry[];
  step: number;
  isMenuOpen: boolean;
  onMenu: (open: boolean) => void;
  onStep: (step: number) => void;
}

/** One stop of "Show me around". The page is open behind it and the menu item has a ring. */
export function TourCard({
  stops,
  step,
  language,
  words,
  isMenuOpen,
  onMenu,
  onStep,
  onClose,
  ...frame
}: TourCardProps) {
  const stop = stops[step];
  const isLast = step === stops.length - 1;
  return (
    <Frame
      {...frame}
      isOnTop
      label={words.tourCard}
      title={`${guidePlace(stop)} (${words.stopOf(step + 1, stops.length)})`}
      focusKey={stop.id}
      words={words}
      onClose={onClose}
      buttons={
        <>
          <Button variant="ghost" onClick={onClose}>
            {words.stop}
          </Button>
          <span className="ml-auto flex gap-2">
            {step > 0 && (
              <Button variant="secondary" onClick={() => onStep(step - 1)}>
                {words.back}
              </Button>
            )}
            <Button onClick={() => (isLast ? onClose() : onStep(step + 1))}>
              {isLast ? words.finish : words.next}
            </Button>
          </span>
        </>
      }
    >
      <p>{stop.answer[language]}</p>
      <p className="text-muted-foreground text-xs">{words.inMenu(guideMenuPath(stop.nav))}</p>
      <button
        type="button"
        onClick={() => onMenu(!isMenuOpen)}
        className="text-primary inline-flex min-h-10 items-center text-sm font-medium hover:underline lg:hidden"
      >
        {isMenuOpen ? words.hideMenu : words.showMenu}
      </button>
    </Frame>
  );
}

/** The steps of an answer, kept on the page the person went to. */
export function StepsCard({
  entry,
  language,
  words,
  onClose,
  ...frame
}: CardProps & { entry: GuideEntry }) {
  return (
    <Frame
      {...frame}
      label={words.steps}
      title={entry.title[language]}
      focusKey={entry.id}
      words={words}
      onClose={onClose}
      buttons={
        <Button className="ml-auto" onClick={onClose}>
          {words.done}
        </Button>
      }
    >
      <GuideSteps entry={entry} language={language} />
    </Frame>
  );
}

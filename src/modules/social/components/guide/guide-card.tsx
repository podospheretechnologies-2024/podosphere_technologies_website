'use client';

import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@/shared/components/ui/button';
import { cn } from '@/shared/lib/cn';
import { guideMenuPath, guidePlace } from '../../config/guide';
import { useHostInDialog } from '../../hooks/use-guide';
import type { GuideWords } from '../../lib/guide-words';
import type { GuideEntry, GuideLanguage } from '../../types/guide';
import { Disha } from './disha';
import { GuideSteps } from './guide-answer';

const iconButton =
  'text-muted-foreground hover:bg-surface-muted hover:text-foreground focus-visible:outline-primary flex size-10 shrink-0 items-center justify-center rounded-lg transition focus-visible:outline-2';

interface HeadProps {
  title: string;
  /** What is left of the card when it is folded. */
  line: ReactNode;
  /** The next thing to press, for the folded card. */
  quick: ReactNode;
  words: GuideWords;
  isFolded: boolean;
  onFold: (isFolded: boolean) => void;
  headingRef?: Ref<HTMLHeadingElement>;
  children?: ReactNode;
}

function Head({ title, line, quick, words, isFolded, onFold, headingRef, children }: HeadProps) {
  const foldLabel = isFolded ? words.unfold : words.fold;
  return (
    <div className="flex items-center gap-2 py-1.5 pr-1.5 pl-3">
      <Disha mood="found" className="size-9" />
      <h2
        ref={headingRef}
        tabIndex={-1}
        className={cn(
          'min-w-0 flex-1 text-sm break-words outline-none',
          isFolded ? 'line-clamp-2 sm:line-clamp-1' : 'font-semibold'
        )}
      >
        {isFolded ? line : title}
      </h2>
      {isFolded && quick}
      <button
        key="fold"
        type="button"
        onClick={() => onFold(!isFolded)}
        aria-label={foldLabel}
        title={foldLabel}
        className={iconButton}
      >
        {isFolded ? (
          <ChevronUp aria-hidden className="size-5" />
        ) : (
          <ChevronDown aria-hidden className="size-5" />
        )}
      </button>
      {!isFolded && children}
    </div>
  );
}

interface FrameProps extends Omit<HeadProps, 'headingRef' | 'children'> {
  label: string;
  /** Another stop: the focus goes to its title, so that it is read out. */
  focusKey: string;
  lang: string;
  /** Above the menu of a phone, which the tour points into. */
  isOnTop?: boolean;
  /** Above a box to write in at the bottom of the page. */
  isHigh: boolean;
  /** Out of the way on a phone while somebody writes on the page. */
  isAside: boolean;
  /** The same steps are in an open dialog, in front of this card. */
  isHidden?: boolean;
  onClose: () => void;
  children: ReactNode;
  buttons: ReactNode;
}

/** A small card over the page. The page stays usable, and leaves room for it at its end. */
function Frame({
  label,
  focusKey,
  lang,
  isOnTop,
  isHigh,
  isAside,
  isHidden,
  onClose,
  children,
  buttons,
  ...head
}: FrameProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), [focusKey]);
  const { isFolded, words } = head;
  return (
    <section
      aria-label={label}
      lang={lang}
      data-guide-card={isFolded ? 'folded' : 'open'}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onClose();
      }}
      className={cn(
        'border-border bg-surface text-foreground fixed inset-x-3 flex-col rounded-2xl border shadow-2xl sm:right-4 sm:left-auto sm:w-96 print:hidden',
        isHigh
          ? 'bottom-44 max-h-[min(45dvh,calc(100dvh-13rem))]'
          : 'bottom-[max(0.75rem,env(safe-area-inset-bottom))] max-h-[45dvh] sm:max-h-[70dvh]',
        isOnTop ? 'z-[55]' : 'z-30',
        isHidden ? 'hidden' : 'flex',
        isAside && 'max-md:hidden'
      )}
    >
      <Head {...head} headingRef={heading}>
        <button type="button" onClick={onClose} aria-label={words.close} className={iconButton}>
          <X aria-hidden className="size-5" />
        </button>
      </Head>
      {!isFolded && (
        <>
          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 pb-2 text-sm">
            {children}
          </div>
          <div className="flex flex-wrap items-center gap-2 px-3 pb-3">{buttons}</div>
        </>
      )}
    </section>
  );
}

interface CardProps {
  language: GuideLanguage;
  lang: string;
  words: GuideWords;
  isHigh: boolean;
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
  const [isFolded, setIsFolded] = useState(false);
  const stop = stops[step];
  const isLast = step === stops.length - 1;
  const title = `${guidePlace(stop)} (${words.stopOf(step + 1, stops.length)})`;
  const next = (
    <Button onClick={() => (isLast ? onClose() : onStep(step + 1))}>
      {isLast ? words.finish : words.next}
    </Button>
  );
  return (
    <Frame
      {...frame}
      isOnTop
      label={words.tourCard}
      title={title}
      line={title}
      quick={next}
      isFolded={isFolded}
      onFold={setIsFolded}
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
            {next}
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

interface StepsCardProps extends CardProps {
  entry: GuideEntry;
  /** A right this person lacks for it, in words. */
  note?: string | null;
}

/**
 * The steps of an answer, kept on the page the person went to. A step that opens a dialog would hide
 * them, because a dialog lies over everything, so they are then a line at the top of the dialog.
 */
export function StepsCard({ entry, note, language, words, onClose, ...frame }: StepsCardProps) {
  const [at, setAt] = useState(0);
  const [isFolded, setIsFolded] = useState(false);
  const [isFoldedInDialog, setIsFoldedInDialog] = useState(true);
  const host = useHostInDialog();
  const steps = entry.steps[language];
  const isLast = at === steps.length - 1;

  const next = !isLast && <Button onClick={() => setAt(at + 1)}>{words.next}</Button>;
  const back = at > 0 && (
    <Button variant="secondary" onClick={() => setAt(at - 1)}>
      {words.back}
    </Button>
  );
  const head = {
    title: entry.title[language],
    line: <span aria-live="polite">{words.stepLine(at + 1, steps.length, steps[at])}</span>,
    words,
  };
  return (
    <>
      <Frame
        {...frame}
        {...head}
        label={words.steps}
        quick={next || <Button onClick={onClose}>{words.done}</Button>}
        isFolded={isFolded}
        onFold={setIsFolded}
        isHidden={host !== null}
        focusKey={entry.id}
        onClose={onClose}
        buttons={
          <>
            {back}
            {next}
            <Button variant={isLast ? 'primary' : 'ghost'} className="ml-auto" onClick={onClose}>
              {words.done}
            </Button>
          </>
        }
      >
        {note && <p className="text-warning">{note}</p>}
        <GuideSteps entry={entry} language={language} at={at} />
      </Frame>
      {host &&
        createPortal(
          <section aria-label={words.steps} lang={frame.lang}>
            <Head {...head} quick={next} isFolded={isFoldedInDialog} onFold={setIsFoldedInDialog} />
            {!isFoldedInDialog && (
              <div className="space-y-2 px-3 pb-3">
                <GuideSteps entry={entry} language={language} at={at} />
                <div className="flex justify-end gap-2">
                  {back}
                  {next}
                </div>
              </div>
            )}
          </section>,
          host
        )}
    </>
  );
}

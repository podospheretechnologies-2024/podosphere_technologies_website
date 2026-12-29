'use client';

import { ArrowRight, ChevronDown } from 'lucide-react';
import Link from 'next/link';
import { useId, type MouseEvent } from 'react';
import { cn } from '@/shared/lib/cn';
import { guidePlace } from '../../config/guide';
import type { GuideWords } from '../../lib/guide-words';
import type { GuideEntry, GuideLanguage } from '../../types/guide';

interface GuideStepsProps {
  entry: GuideEntry;
  language: GuideLanguage;
  /** The step a person is at, for steps that stay on the page. */
  at?: number;
}

export function GuideSteps({ entry, language, at }: GuideStepsProps) {
  return (
    <ol className="space-y-1.5 text-sm">
      {entry.steps[language].map((step, index) => (
        <li
          key={step}
          aria-current={index === at ? 'step' : undefined}
          className={cn('flex gap-2', index === at && 'font-medium')}
        >
          <span
            aria-hidden
            className={cn(
              'mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold',
              index === at ? 'bg-primary text-primary-foreground' : 'bg-primary/10 text-primary'
            )}
          >
            {index + 1}
          </span>
          <span className="min-w-0 break-words">{step}</span>
        </li>
      ))}
    </ol>
  );
}

interface GuideAnswerItemProps {
  entry: GuideEntry;
  language: GuideLanguage;
  words: GuideWords;
  /** A right this person lacks for it, in words. */
  note?: string | null;
  isOpen: boolean;
  onToggle: () => void;
  /** The person goes to the page of this answer in this tab. */
  onGo: (entry: GuideEntry) => void;
}

/** One question of the list; open, it shows the answer, the steps and the way there. */
export function GuideAnswerItem({
  entry,
  language,
  words,
  note,
  isOpen,
  onToggle,
  onGo,
}: GuideAnswerItemProps) {
  const id = useId();
  return (
    <li className="border-border overflow-hidden rounded-xl border">
      <button
        type="button"
        aria-expanded={isOpen}
        aria-controls={id}
        onClick={onToggle}
        className="hover:bg-surface-muted focus-visible:outline-primary flex min-h-11 w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm font-medium transition focus-visible:outline-2 focus-visible:-outline-offset-2"
      >
        <span className="min-w-0 break-words">{entry.title[language]}</span>
        <ChevronDown
          aria-hidden
          className={cn(
            'text-muted-foreground size-4 shrink-0 motion-safe:transition-transform',
            isOpen && 'rotate-180'
          )}
        />
      </button>
      <div id={id} hidden={!isOpen} className="space-y-3 px-3 pt-1 pb-3">
        <p className="text-muted-foreground text-sm">{entry.answer[language]}</p>
        {note && <p className="text-warning text-sm">{note}</p>}
        <GuideSteps entry={entry} language={language} />
        <Link
          href={entry.href}
          prefetch={false}
          onClick={(event: MouseEvent) => {
            // A new tab leaves this page as it is.
            if (!event.metaKey && !event.ctrlKey && !event.shiftKey) onGo(entry);
          }}
          className="bg-primary text-primary-foreground focus-visible:outline-primary inline-flex min-h-10 max-w-full items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          <span className="min-w-0 break-words">{words.go(guidePlace(entry))}</span>
          <ArrowRight aria-hidden className="size-4 shrink-0" />
        </Link>
      </div>
    </li>
  );
}

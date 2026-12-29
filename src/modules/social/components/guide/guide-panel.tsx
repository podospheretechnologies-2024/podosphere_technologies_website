'use client';

import { Compass, Search, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { inputClass } from '@/shared/components/ui/input';
import { SegmentedControl } from '@/shared/components/ui/segmented-control';
import { cn } from '@/shared/lib/cn';
import {
  GUIDE_LANGUAGES,
  GUIDE_LIMITS,
  GUIDE_NAME,
  guidePlace,
  guideQuestions,
} from '../../config/guide';
import { buildGuideIndex, findGuide } from '../../lib/guide-search';
import type { GuideWords } from '../../lib/guide-words';
import type { GuideAnswer, GuideEntry, GuideLanguage } from '../../types/guide';
import { Disha, type DishaMood } from './disha';
import { GuideAnswerItem } from './guide-answer';
import { GuideAsk } from './guide-ask';

export interface GuidePanelProps {
  entries: readonly GuideEntry[];
  /** The entry about the open page. */
  page: GuideEntry | null;
  clientId: string | null;
  /** Path and query of the open page. */
  path: string;
  language: GuideLanguage;
  words: GuideWords;
  titleId: string;
  /** What to say about a right this person lacks, or null. */
  noteOf: (entry: GuideEntry) => string | null;
  onLanguage: (language: GuideLanguage) => void;
  onGo: (entry: GuideEntry) => void;
  onTour: () => void;
  onClose: () => void;
}

/** What Disha says: about the open page, answers from the list, and a free question to the AI. */
export function GuidePanel({
  entries,
  page,
  clientId,
  path,
  language,
  words,
  titleId,
  noteOf,
  onLanguage,
  onGo,
  onTour,
  onClose,
}: GuidePanelProps) {
  const [text, setText] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const [asked, setAsked] = useState<{ question: string; answer: GuideAnswer } | null>(null);
  /** The entry a person opened or closed; without one the first answer is open. */
  const [chosen, setChosen] = useState<string | null>(null);
  const index = useMemo(() => buildGuideIndex(entries), [entries]);
  const question = text.trim();
  const { entries: found, fits } = useMemo(() => findGuide(index, text), [index, text]);
  const answer = asked?.question === question ? asked.answer : null;
  const ready = guideQuestions(entries, page?.nav ?? null);

  const byAi = answer?.entryIds.flatMap((id) => entries.find((entry) => entry.id === id) ?? []);
  const shown = !question ? ready : answer?.found ? byAi! : found.length || !answer ? found : ready;
  // Opened by itself only when it is the answer.
  const openId = chosen ?? (question && (fits || answer?.found) ? shown[0]?.id : null);
  const mood: DishaMood = isBusy
    ? 'thinking'
    : !question
      ? 'idle'
      : answer
        ? answer.found
          ? 'found'
          : 'lost'
        : fits
          ? 'found'
          : 'lost';

  function type(next: string) {
    setText(next);
    setChosen(null);
  }

  return (
    <div className="flex h-[85dvh] flex-col sm:h-auto sm:max-h-[min(42rem,calc(100dvh-2rem))]">
      <header className="border-border flex items-center gap-2 border-b py-2 pr-2 pl-3">
        <Disha mood={mood} className="size-11" />
        <h2
          id={titleId}
          tabIndex={-1}
          data-guide-focus
          className="min-w-0 flex-1 truncate text-base font-semibold outline-none"
        >
          {GUIDE_NAME}
        </h2>
        <div className="shrink-0 [&_button]:min-h-10 [&>div]:flex-nowrap">
          <SegmentedControl
            label={words.language}
            options={GUIDE_LANGUAGES}
            value={language}
            onChange={onLanguage}
          />
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={words.close}
          className="text-muted-foreground hover:bg-surface-muted hover:text-foreground flex size-10 shrink-0 items-center justify-center rounded-lg transition"
        >
          <X aria-hidden className="size-5" />
        </button>
      </header>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3 sm:p-4">
        <div>
          <label htmlFor={`${titleId}-question`} className="text-sm font-medium">
            {words.ask}
          </label>
          <div className="relative mt-1">
            <Search
              aria-hidden
              className="text-muted-foreground pointer-events-none absolute top-3.5 left-3 size-4"
            />
            <input
              id={`${titleId}-question`}
              type="text"
              value={text}
              maxLength={GUIDE_LIMITS.question}
              placeholder={words.askHint}
              autoComplete="off"
              enterKeyHint="search"
              onChange={(event) => type(event.target.value)}
              className={cn(inputClass, 'h-11 pr-11 pl-9 text-base sm:text-sm')}
            />
            {text && (
              <button
                type="button"
                aria-label={words.clear}
                onClick={() => {
                  type('');
                  document.getElementById(`${titleId}-question`)?.focus();
                }}
                className="text-muted-foreground hover:text-foreground absolute top-0.5 right-0.5 flex size-10 items-center justify-center"
              >
                <X aria-hidden className="size-4" />
              </button>
            )}
          </div>
        </div>

        {!question && page && (
          <section aria-labelledby={`${titleId}-page`} className="space-y-2">
            <h3 id={`${titleId}-page`} className="text-sm font-semibold">
              {words.onThisPage}: {guidePlace(page)}
            </h3>
            <p className="text-sm">{page.answer[language]}</p>
            <ul className="text-muted-foreground list-disc space-y-1 pl-5 text-sm">
              {page.steps[language].map((thing) => (
                <li key={thing}>{thing}</li>
              ))}
            </ul>
          </section>
        )}

        <section
          aria-label={question ? words.answers(shown.length) : words.questions}
          className="space-y-2"
        >
          {!question && <h3 className="text-sm font-semibold">{words.questions}</h3>}
          <div role="status" className="space-y-1 text-sm empty:hidden">
            {question && isBusy && <p className="sr-only">{words.thinking}</p>}
            {question && !isBusy && answer?.found && answer.text && (
              <>
                <p className="break-words">{answer.text}</p>
                <p className="text-muted-foreground text-xs">{words.aiSays}</p>
              </>
            )}
            {question && !isBusy && answer && !answer.found && <p>{words.aiLost}</p>}
            {question &&
              !isBusy &&
              !answer &&
              (found.length ? (
                <p className={fits ? 'sr-only' : ''}>
                  {fits ? words.answers(found.length) : words.nearAnswers}
                </p>
              ) : (
                <p className="text-muted-foreground">{words.noAnswers}</p>
              ))}
          </div>
          {shown.length > 0 && (
            <ul className="space-y-2">
              {shown.map((entry) => (
                <GuideAnswerItem
                  key={entry.id}
                  entry={entry}
                  language={language}
                  words={words}
                  note={noteOf(entry)}
                  isOpen={entry.id === openId}
                  onToggle={() => setChosen(entry.id === openId ? '' : entry.id)}
                  onGo={onGo}
                />
              ))}
            </ul>
          )}
          {question.length >= 3 && !answer && (
            <GuideAsk
              clientId={clientId}
              question={question}
              path={path}
              language={language}
              words={words}
              onBusy={setIsBusy}
              onAnswer={(about, result) => {
                setAsked({ question: about, answer: result });
                setChosen(null);
              }}
              onHowToKey={() =>
                type(entries.find((entry) => entry.id === 'ai-key')?.title[language] ?? '')
              }
            />
          )}
        </section>
      </div>

      <footer className="border-border space-y-2 border-t p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-4">
        <Button variant="secondary" onClick={onTour} className="w-full">
          <Compass aria-hidden className="size-4" />
          {words.tour}
        </Button>
        <p className="text-muted-foreground text-xs">{words.linksOnly}</p>
      </footer>
    </div>
  );
}

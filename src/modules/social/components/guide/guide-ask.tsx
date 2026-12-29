'use client';

import { Button } from '@/shared/components/ui/button';
import { useAction } from '../../hooks/use-ai-team';
import { useGuideStatus } from '../../hooks/use-guide';
import { askGuide, shortUsd } from '../../lib/guide.client';
import type { GuideWords } from '../../lib/guide-words';
import type { GuideAnswer, GuideLanguage } from '../../types/guide';
import { Problem } from '../ai-team/team-ui';

interface GuideAskProps {
  /** Null = no single client is picked. */
  clientId: string | null;
  question: string;
  path: string;
  language: GuideLanguage;
  words: GuideWords;
  onBusy: (busy: boolean) => void;
  onAnswer: (question: string, answer: GuideAnswer) => void;
  /** Shows the entry about adding an AI key. */
  onHowToKey: () => void;
}

/** A free question to the AI. It starts only with the button, and its cost stands below it. */
export function GuideAsk({
  clientId,
  question,
  path,
  language,
  words,
  onBusy,
  onAnswer,
  onHowToKey,
}: GuideAskProps) {
  const { data: status } = useGuideStatus(clientId);
  const { busy, error, run } = useAction<'ask'>();

  if (clientId && !status) return null;
  if (!clientId || !status?.aiReady) {
    return (
      <p className="text-muted-foreground text-xs">
        {clientId ? words.needsKey : words.needsClient}{' '}
        {clientId && (
          <button
            type="button"
            onClick={onHowToKey}
            className="text-primary inline-flex min-h-10 items-center font-medium hover:underline"
          >
            {words.howToKey}
          </button>
        )}
      </p>
    );
  }

  async function ask() {
    onBusy(true);
    await run('ask', async () =>
      onAnswer(question, await askGuide(clientId!, { question, path, language }))
    );
    onBusy(false);
  }

  return (
    <div className="space-y-1.5">
      <Button
        variant="ai"
        disabled={busy !== null || question.length < 3}
        onClick={() => void ask()}
        className="w-full"
      >
        {busy ? words.thinking : words.askAi}
      </Button>
      <p className="text-muted-foreground text-xs">
        {words.cost(shortUsd(status.askUsd), status.clientKey)}
      </p>
      <Problem>{error}</Problem>
    </div>
  );
}

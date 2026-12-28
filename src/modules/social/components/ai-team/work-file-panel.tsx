'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { SOCIAL_BASE_PATH } from '../../config/navigation';
import { useAction } from '../../hooks/use-ai-team';
import { aiTeamUrl, plural, uploadWorkAnswers } from '../../lib/ai-team.client';
import type { AiTeamWorkImport } from '../../types/ai-team';
import { Panel } from '../growth/growth-ui';
import { Problem, SkippedList } from './team-ui';

interface WorkFilePanelProps {
  clientId: string;
  aiReady: boolean;
  /** Jobs that wait for an answer. */
  waiting: number;
  canDraft: boolean;
  /** The file can hold parts of the client's chat. */
  canChat: boolean;
  onChanged: () => Promise<unknown>;
}

/** Without an AI key the work goes out as one file, Claude does it, and it comes back as a file. */
export function WorkFilePanel({
  clientId,
  aiReady,
  waiting,
  canDraft,
  canChat,
  onChanged,
}: WorkFilePanelProps) {
  const input = useRef<HTMLInputElement>(null);
  const [result, setResult] = useState<AiTeamWorkImport | null>(null);
  const { busy, error, run } = useAction<'upload'>();

  function upload(file: File) {
    setResult(null);
    void run('upload', async () => {
      setResult(await uploadWorkAnswers(clientId, file));
      await onChanged();
    });
  }

  return (
    <Panel title={aiReady ? 'Work file' : 'This client has no AI key'}>
      <p className="text-muted-foreground text-sm">
        {aiReady ? (
          'Some work was asked for before this client had an AI key. It is still in the work file.'
        ) : (
          <>
            The team still works, with one step more: everything you ask for goes into a work file.
            Or add a key on the{' '}
            <Link href={`${SOCIAL_BASE_PATH}/ai`} className="text-primary hover:underline">
              AI assistant page
            </Link>
            , then it works by itself.
          </>
        )}
      </p>
      {canDraft && !canChat && (
        <p className="text-muted-foreground text-sm">
          The file can hold parts of the client’s chat, so somebody who may read the chat has to
          download it and put the answers back.
        </p>
      )}
      {canDraft && canChat && (
        <>
          <ol className="list-decimal space-y-1 pl-5 text-sm">
            <li>Press the buttons on this page, for example “Start research” or “Make”.</li>
            <li>Download the work file and give it to Claude.</li>
            <li>Put the answers file back here.</li>
          </ol>
          <div className="flex flex-wrap items-center gap-2">
            {waiting > 0 && (
              <a
                href={aiTeamUrl(clientId, '/work')}
                download
                className="border-border bg-surface hover:bg-surface-muted inline-flex h-8 items-center rounded-lg border px-3 text-sm font-medium transition"
              >
                Download the work file ({plural(waiting, 'task')})
              </a>
            )}
            <Button
              variant="secondary"
              size="sm"
              disabled={busy !== null}
              onClick={() => input.current?.click()}
            >
              {busy ? 'Reading…' : 'Put the answers back'}
            </Button>
            <input
              ref={input}
              type="file"
              accept="application/json,.json"
              aria-label="Answers file"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) upload(file);
              }}
            />
          </div>
        </>
      )}
      <p className="text-muted-foreground text-sm">
        {waiting > 0
          ? `${plural(waiting, 'task')} in the file ${waiting === 1 ? 'waits' : 'wait'} for an answer.`
          : 'Nothing is in the file right now.'}
      </p>
      <Problem>{error}</Problem>
      {result && (
        <div role="status" className="space-y-1 text-sm">
          <p>
            {result.stored === 0
              ? 'No answer from this file was saved.'
              : `${plural(result.stored, 'answer')} saved. Look at them below before you use them.`}
          </p>
          <SkippedList skipped={result.skipped} />
        </div>
      )}
    </Panel>
  );
}

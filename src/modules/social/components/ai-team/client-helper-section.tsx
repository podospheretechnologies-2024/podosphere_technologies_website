'use client';

import { Send, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { SegmentedControl } from '@/shared/components/ui/segmented-control';
import {
  AI_TEAM_ROLE_INFO,
  CLIENT_MESSAGE_LANGUAGE_LABELS,
  CLIENT_MESSAGE_LANGUAGES,
  CLIENT_MESSAGE_MAX_LENGTH,
  MADE_LIMITS,
  type ClientMessageLanguage,
} from '../../config/ai-team';
import { SOCIAL_BASE_PATH } from '../../config/navigation';
import { SEND_TO_CLIENT_MAX } from '../../config/posts';
import { useAction } from '../../hooks/use-ai-team';
import {
  closeClientMessage,
  hasOpenCheck,
  isBusy,
  plural,
  writeClientMessage,
} from '../../lib/ai-team.client';
import { AGENCY_CHAT_ROUTE, sendChat } from '../../lib/client-chat.client';
import { sendPostsToClient } from '../../lib/posts.client';
import type { AiTeamOverview, TeamMessage } from '../../types/ai-team';
import type { SendManyResponse } from '../../types/post';
import { CopyButton, Panel } from '../growth/growth-ui';
import { SendToClientDialog } from '../posts/send-to-client';
import { ConfirmDialog, Problem, TextField } from './team-ui';

const KINDS: readonly { value: TeamMessage['kind']; label: string }[] = [
  { value: 'approval', label: 'Ask for approval' },
  { value: 'reply', label: 'Reply to the client' },
];

const LANGUAGES = CLIENT_MESSAGE_LANGUAGES.map((value) => ({
  value,
  label: CLIENT_MESSAGE_LANGUAGE_LABELS[value],
}));

interface ClientHelperSectionProps {
  clientId: string;
  overview: AiTeamOverview;
  canDraft: boolean;
  onChanged: () => Promise<unknown>;
}

/** Writes; a person reads, changes and sends. Nothing leaves this box without a press. */
export function ClientHelperSection({
  clientId,
  overview,
  canDraft,
  onChanged,
}: ClientHelperSectionProps) {
  const { client, month, message, chatOpen, clientWaits, posts } = overview;
  const job = message?.job ?? null;
  const result = message?.result ?? null;
  const version = job?.updatedAt ?? '';

  const [kind, setKind] = useState<TeamMessage['kind'] | null>(null);
  const [language, setLanguage] = useState<ClientMessageLanguage | null>(null);
  const [wish, setWish] = useState('');
  /** Own changes to the text, with the version they were made on. */
  const [edited, setEdited] = useState<{ version: string; text: string } | null>(null);
  const [asking, setAsking] = useState(false);
  const [sentText, setSentText] = useState<string | null>(null);
  const [check, setCheck] = useState<{ answer: SendManyResponse; left: number } | null>(null);
  const { busy, error, run } = useAction<'write' | 'check'>();

  const wantedKind = kind ?? (clientWaits ? 'reply' : (result?.kind ?? 'approval'));
  const wantedLanguage = language ?? result?.language ?? 'english';
  const text = edited?.text ?? result?.text ?? '';
  const isNewer = edited !== null && edited.version !== version && edited.text !== result?.text;
  const writing = isBusy(job);
  /** Sent, or put away by somebody: the same words must not go out twice. */
  const isDone = job?.state === 'ACCEPTED' && text === result?.text;
  const ready = posts.filter((post) => post.step === 'READY').map((post) => post.group);
  const chatHref = `${SOCIAL_BASE_PATH}/client-chat?${new URLSearchParams({ chat: clientId })}`;

  function write() {
    const isChanged = edited !== null && edited.text !== result?.text;
    if (isChanged && !window.confirm('Write a new message? Your changes to this one go away.')) {
      return;
    }
    void run('write', async () => {
      await writeClientMessage(clientId, {
        kind: wantedKind,
        language: wantedLanguage,
        month,
        wish: wantedKind === 'reply' ? wish : '',
      });
      setEdited(null);
      setSentText(null);
      await onChanged();
    });
  }

  /** Nothing is sent here: the server says which posts can go, and the window shows it. */
  function askToSendPosts() {
    void run('check', async () => {
      const batch = ready.slice(0, SEND_TO_CLIENT_MAX);
      const answer = await sendPostsToClient(clientId, batch, false);
      setCheck({ answer, left: ready.length - batch.length });
    });
  }

  return (
    <Panel title="5. Client helper">
      <p className="text-muted-foreground text-sm">
        {AI_TEAM_ROLE_INFO.CLIENT_HELPER.does} Nothing is sent by itself.
      </p>
      {clientWaits && (
        <p className="text-warning text-sm">
          {client.name} wrote last and waits for an answer.{' '}
          <Link href={chatHref} className="text-primary hover:underline">
            Read the chat
          </Link>
        </p>
      )}

      {canDraft && (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            write();
          }}
        >
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            <SegmentedControl
              label="What to write"
              options={KINDS}
              value={wantedKind}
              onChange={setKind}
              disabled={writing}
            />
            <SegmentedControl
              label="Language"
              options={LANGUAGES}
              value={wantedLanguage}
              onChange={setLanguage}
              disabled={writing}
            />
          </div>
          {wantedKind === 'reply' && (
            <TextField
              label="What should it say? (optional)"
              value={wish}
              maxLength={MADE_LIMITS.wish}
              placeholder="Tell them the photos come on Monday"
              onChange={setWish}
            />
          )}
          <Button type="submit" variant="ai" disabled={writing || busy !== null}>
            <Sparkles aria-hidden className="size-4" />
            {writing || busy === 'write' ? 'Writing…' : result ? 'Write a new one' : 'Write it'}
          </Button>
        </form>
      )}
      <div role="status" className="text-muted-foreground text-sm empty:hidden">
        {job?.state === 'NEEDS_ANSWER' &&
          'The message is in the work file and waits for an answer.'}
      </div>
      {job?.state === 'FAILED' && (
        <Problem>The message was not written. {job.note ?? 'Try again.'}</Problem>
      )}
      <Problem>{error}</Problem>

      {result && (
        <div className="border-border space-y-3 border-t pt-4">
          {isNewer && (
            <p role="alert" className="text-warning text-sm">
              There is a newer text. You still see yours.{' '}
              <button
                type="button"
                className="text-primary font-medium hover:underline"
                onClick={() => setEdited(null)}
              >
                Show the new one
              </button>
            </p>
          )}
          <fieldset disabled={!canDraft || writing} className="min-w-0">
            <TextField
              label={`Message to ${client.name}`}
              value={text}
              rows={8}
              maxLength={CLIENT_MESSAGE_MAX_LENGTH}
              showCount
              hint="Read it and change what you want before you send it."
              onChange={(next) => setEdited({ version: edited?.version ?? version, text: next })}
            />
          </fieldset>
          <div className="flex flex-wrap items-center gap-3">
            <CopyButton label="Copy" text={text} />
            {canDraft && job?.state === 'READY' && (
              <Button
                size="sm"
                variant="ghost"
                disabled={busy !== null}
                onClick={() =>
                  void run('write', async () => {
                    await closeClientMessage(clientId, version);
                    await onChanged();
                  })
                }
              >
                Done with this message
              </Button>
            )}
            {canDraft &&
              (chatOpen ? (
                <Button
                  size="sm"
                  disabled={
                    writing || !text.trim() || sentText === text || isDone || hasOpenCheck(text)
                  }
                  onClick={() => setAsking(true)}
                >
                  <Send aria-hidden className="size-3.5" />
                  Send in the client’s chat
                </Button>
              ) : (
                <p className="text-muted-foreground text-xs">
                  The Chat tab of this client is closed, so copy the text and send it your own way.
                </p>
              ))}
          </div>
          {hasOpenCheck(text) && (
            <p role="alert" className="text-warning text-sm">
              Check the fact at the top first, then take that line out.
            </p>
          )}
          {isDone && sentText === null && (
            <p role="status" className="text-muted-foreground text-sm">
              This message was sent, or somebody marked it as done.
            </p>
          )}
          {sentText !== null && (
            <p role="status" className="text-success text-sm">
              Sent to {client.name}.{' '}
              <Link href={chatHref} className="text-primary hover:underline">
                Open the chat
              </Link>
            </p>
          )}
        </div>
      )}

      {canDraft && wantedKind === 'approval' && (
        <div className="border-border flex flex-wrap items-center gap-3 border-t pt-4">
          <Button
            size="sm"
            variant="secondary"
            disabled={ready.length === 0 || busy !== null}
            onClick={askToSendPosts}
          >
            <Send aria-hidden className="size-3.5" />
            {busy === 'check' ? 'Checking…' : 'Send the ready posts to the client'}
          </Button>
          <p className="text-muted-foreground text-xs">
            {ready.length === 0
              ? 'No post of this month is ready yet.'
              : `${plural(ready.length, 'post')} ready. You see the list before anything goes out.`}
          </p>
        </div>
      )}

      {asking && (
        <ConfirmDialog
          title={`Send this to ${client.name}?`}
          confirmLabel={`Send to ${client.name}`}
          busyLabel="Sending…"
          onConfirm={async () => {
            const closed = await closeClientMessage(clientId, edited?.version ?? version);
            try {
              await sendChat(`${AGENCY_CHAT_ROUTE}/${clientId}`, { text: text.trim(), files: [] });
            } catch (sendError) {
              await closeClientMessage(clientId, closed.version, false).catch(() => undefined);
              void onChanged();
              throw sendError;
            }
            setSentText(text);
            setEdited((own) => own && { ...own, version: closed.version });
            void onChanged();
          }}
          onClose={() => setAsking(false)}
        >
          {result?.kind === 'approval' && ready.length > 0 && (
            <p className="text-warning">
              {plural(ready.length, 'post')} of this month {ready.length === 1 ? 'is' : 'are'} not
              with the client yet, so they cannot approve {ready.length === 1 ? 'it' : 'them'}. Send
              the posts first, with the button below this message.
            </p>
          )}
          <p>
            It goes into the chat of the client portal now. People at {client.name} can read it.
          </p>
          <p className="border-border bg-surface-muted max-h-72 overflow-y-auto rounded-lg border p-3 break-words whitespace-pre-wrap">
            {text.trim()}
          </p>
        </ConfirmDialog>
      )}
      {check && (
        <SendToClientDialog
          clientId={clientId}
          check={check.answer}
          left={check.left}
          onSent={() => void onChanged()}
          onClose={() => setCheck(null)}
        />
      )}
    </Panel>
  );
}

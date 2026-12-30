'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Modal } from '@/shared/components/ui/modal';
import { ApiError } from '@/shared/lib/fetcher';
import { useOwnOnly } from '../../hooks/use-client-rights';
import { useInboxThread } from '../../hooks/use-inbox';
import {
  addInboxNote,
  errorText,
  hideInboxComment,
  platformName,
  removeInboxComment,
  sendInboxReply,
  triageInboxThread,
  updateInboxThread,
  type ComposerMode,
  type InboxMember,
  type UpdateInboxThreadInput,
} from '../../lib/inbox.client';
import { assignableMembers } from '../../lib/inbox-access';
import { deleteVisitorChat } from '../../lib/website-chat.client';
import type { InboxThreadItem } from '../../types/inbox';
import { useWorkspaceRole } from '../shell/workspace-role-context';
import { ChatComposer } from './chat-composer';
import { ChatDetails } from './chat-details';
import { ChatHeader } from './chat-header';
import { ChatTimeline } from './chat-timeline';

/** One open chat: the conversation and, on wide screens, its details. Mount it with the id as key. */
export function ChatThread({
  id,
  members,
  labelSuggestions,
  userName,
  drafts,
  setDraft,
  onBack,
  onChanged,
  onGiven,
}: {
  id: string;
  members: InboxMember[];
  labelSuggestions: string[];
  userName: string | null;
  drafts: Record<string, string>;
  setDraft: (key: string, text: string) => void;
  onBack: () => void;
  /** The list and its counts are out of date. */
  onChanged: () => void;
  /** The chat went to this person, and whoever gave it does not see it any more. */
  onGiven?: (name: string) => void;
}) {
  const { data: chat, error: loadError, mutate } = useInboxThread(id);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const { canManageCampaigns: isAdmin } = useWorkspaceRole();
  const ownOnly = useOwnOnly();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const loaded = Boolean(chat);

  const apply = useCallback(
    (item: InboxThreadItem) => {
      void mutate((current) => current && { ...current, ...item });
      onChanged();
    },
    [mutate, onChanged]
  );

  useEffect(() => {
    if (loaded) headingRef.current?.focus();
  }, [loaded]);

  // Comments under a post are open to the whole team.
  const isPublic = chat?.messages.every((message) => message.kind === 'comment') ?? false;
  const unread = chat?.unread ?? false;
  const lastMessageAt = chat?.lastMessageAt;
  useEffect(() => {
    if (!unread) return;
    // Not worth an error: the chat just stays unread in the list.
    updateInboxThread(id, { unread: false }).then(apply, () => undefined);
  }, [id, unread, lastMessageAt, apply]);

  async function run(label: string, action: () => Promise<void>) {
    if (busy) return;
    setBusy(label);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(errorText(err, 'That did not work. Try again.'));
    } finally {
      setBusy(null);
    }
  }

  function update(input: UpdateInboxThreadInput) {
    void run('Saving…', async () => apply(await updateInboxThread(id, input)));
  }

  function assign(assigneeId: string | null) {
    if (!chat || isPublic || ownOnly.keepsSeeing(chat.clientId, assigneeId)) {
      update({ assigneeId });
      return;
    }
    void run('Saving…', async () => {
      const { assigneeName } = await updateInboxThread(id, { assigneeId });
      onChanged();
      onBack();
      onGiven?.(assigneeName ?? 'someone else');
    });
  }

  function markUnread() {
    void run('Saving…', async () => {
      await updateInboxThread(id, { unread: true });
      onChanged();
      // An open chat counts as read, so leave it.
      onBack();
    });
  }

  function moderate(label: string, action: (id: string) => Promise<unknown>) {
    void run(label, async () => {
      await action(id);
      await mutate();
      onChanged();
    });
  }

  function remove() {
    const place = chat ? platformName(chat.platform) : 'the platform';
    if (window.confirm(`Delete this comment on ${place}? This cannot be undone.`)) {
      moderate('Deleting the comment…', removeInboxComment);
    }
  }

  function removeVisitorChat() {
    const question =
      'This deletes the whole chat for good. Use it when the visitor asks for it. Delete it?';
    if (!window.confirm(question)) return;
    // The answer, also an error, shows in the chat itself.
    setDetailsOpen(false);
    void run('Deleting the chat…', async () => {
      await deleteVisitorChat(id);
      for (const draft of ['reply', 'note']) setDraft(`${id}:${draft}`, '');
      onChanged();
      onBack();
    });
  }

  async function send(mode: ComposerMode, text: string, files: string[]) {
    if (mode === 'note') {
      const note = await addInboxNote(id, text);
      void mutate((current) => current && { ...current, notes: [...current.notes, note] });
      return null;
    }
    const result = await sendInboxReply(id, text, mode, files);
    void mutate(
      (current) =>
        current && {
          ...current,
          ...result,
          messages: [...current.messages, ...result.messages],
        }
    );
    onChanged();
    return result;
  }

  // Deleted by the visitor while it was open here, or a link to a chat of another client.
  const gone = loadError instanceof ApiError && loadError.status === 404;
  if (!chat || gone) {
    return (
      <div className="bg-background flex flex-col items-center justify-center gap-3 p-6 text-sm xl:col-span-2">
        {loadError ? (
          <>
            <p role="alert" className="text-danger text-center">
              {gone
                ? 'This chat is not here any more. It was deleted, someone else has it now, or it belongs to a client that is not picked at the top.'
                : errorText(loadError, 'Could not open this chat')}
            </p>
            <button type="button" className="font-medium underline" onClick={() => void mutate()}>
              Try again
            </button>
          </>
        ) : (
          <p role="status" className="text-muted-foreground">
            Loading messages…
          </p>
        )}
        <button type="button" className="underline lg:hidden" onClick={onBack}>
          Back to chats
        </button>
      </div>
    );
  }

  const details = (
    <ChatDetails
      chat={chat}
      labelSuggestions={labelSuggestions}
      busy={busy !== null}
      onLabels={(labels) => update({ labels })}
      onDeleteVisitorChat={isAdmin ? removeVisitorChat : undefined}
    />
  );
  const commentState = chat.closedAt
    ? 'This comment was deleted.'
    : chat.hiddenAt && 'This comment is hidden from the public.';

  return (
    <>
      <section aria-label="Conversation" className="flex min-h-0 min-w-0 flex-col">
        <ChatHeader
          chat={chat}
          members={assignableMembers(members, [chat.clientId])}
          allowNobody={isPublic || ownOnly.mayLeaveToNobody(chat.clientId)}
          headingRef={headingRef}
          busy={busy !== null}
          onBack={onBack}
          onAssign={assign}
          onToggleClosed={() => update({ status: chat.status === 'closed' ? 'open' : 'closed' })}
          onMarkUnread={markUnread}
          onTriage={() =>
            void run('AI is reading the chat…', async () => apply(await triageInboxThread(id)))
          }
          onHide={() => moderate('Hiding the comment…', hideInboxComment)}
          onRemove={remove}
          onDetails={() => setDetailsOpen(true)}
        />
        {error && (
          <p role="alert" className="text-danger bg-danger/10 px-4 py-2 text-xs">
            {error}
          </p>
        )}
        {loadError && !error && (
          <p role="status" className="text-warning bg-amber-500/10 px-4 py-2 text-xs">
            Could not load new messages. Trying again soon.
          </p>
        )}
        <p role="status" className="text-muted-foreground px-4 pt-2 text-xs empty:hidden">
          {busy ?? commentState}
        </p>
        {chat.autoPausedAt && (
          <div className="border-border bg-surface-muted flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-2 text-xs">
            <p className="min-w-0 flex-1 basis-48">
              Auto replies are paused in this chat, a person is handling it
            </p>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => update({ autoPaused: false })}
              className="font-medium underline disabled:opacity-50"
            >
              Turn back on
            </button>
          </div>
        )}
        <ChatTimeline messages={chat.messages} notes={chat.notes} />
        <ChatComposer
          chat={chat}
          userName={userName}
          drafts={drafts}
          setDraft={setDraft}
          onSend={send}
        />
      </section>
      <aside
        aria-label="Chat details"
        className="border-border hidden min-h-0 overflow-y-auto border-l p-4 xl:block"
      >
        {details}
      </aside>
      <Modal open={detailsOpen} title="Chat details" onClose={() => setDetailsOpen(false)}>
        {detailsOpen && details}
      </Modal>
    </>
  );
}

'use client';

import { useRef, useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Card } from '@/shared/components/ui/card';
import { EmptyState } from '@/shared/components/ui/empty-state';
import { Input } from '@/shared/components/ui/input';
import { Modal } from '@/shared/components/ui/modal';
import { useClientScope } from '../../hooks/use-client-scope';
import { useOwnedSavedReplies } from '../../hooks/use-inbox-tools';
import {
  canEditSavedReply,
  deleteSavedReply,
  saveSavedReply,
  type OwnedSavedReply,
} from '../../lib/inbox-tools.client';
import { errorText } from '../../lib/inbox.client';
import {
  fillSavedReply,
  SAVED_REPLY_BODY_MAX,
  SAVED_REPLY_TITLE_MAX,
  type SavedReplyVariable,
} from '../../lib/saved-reply-vars';
import { Chip, ErrorLine, Field } from './inbox-fields';

const VARIABLE_BUTTONS: { variable: SavedReplyVariable; label: string }[] = [
  { variable: 'name', label: 'Person’s name' },
  { variable: 'client', label: 'Client’s name' },
  { variable: 'me', label: 'Your name' },
];

export function SavedRepliesPanel() {
  const { scopeKey, clients } = useClientScope();
  const { data: replies, error: loadError, mutate } = useOwnedSavedReplies();
  // 'new' opens an empty form.
  const [editing, setEditing] = useState<OwnedSavedReply | 'new' | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const clientName = (id: string | null) => clients.find((client) => client.id === id)?.name;
  const pickedName = clientName(scopeKey);
  const hasShared = replies?.some((reply) => !canEditSavedReply(scopeKey, reply.customerId));

  async function remove(reply: OwnedSavedReply) {
    if (!window.confirm(`Delete the saved reply “${reply.title}”?`)) return;
    setBusyId(reply.id);
    setError(null);
    try {
      await deleteSavedReply(scopeKey, reply.id);
      await mutate();
    } catch (err) {
      setError(errorText(err, 'Could not delete'));
    } finally {
      setBusyId(null);
    }
  }

  if (!replies) {
    return loadError ? (
      <EmptyState
        title="Could not load saved replies"
        description={errorText(loadError, 'Something went wrong')}
        action={
          <Button variant="secondary" onClick={() => void mutate()}>
            Try again
          </Button>
        }
      />
    ) : (
      <p role="status" className="text-muted-foreground py-10 text-center text-sm">
        Loading saved replies…
      </p>
    );
  }

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">Saved replies</h2>
          <p className="text-muted-foreground text-sm">
            Write an answer once, then pick it under “Saved” in any chat. You see the text before it
            is sent.
          </p>
        </div>
        <Button size="sm" onClick={() => setEditing('new')}>
          New reply
        </Button>
      </div>
      {error && <ErrorLine>{error}</ErrorLine>}
      {replies.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          No saved replies yet. Start with a question you answer every day.
        </p>
      ) : (
        <ul className="divide-border divide-y">
          {replies.map((reply) => (
            <li
              key={reply.id}
              className="flex flex-wrap items-start justify-between gap-3 py-3 first:pt-0 last:pb-0"
            >
              <div className="min-w-0 flex-1 basis-60 space-y-1">
                <h3 className="text-sm font-medium [overflow-wrap:anywhere]">{reply.title}</h3>
                <p className="text-muted-foreground truncate text-sm">
                  {reply.body.split('\n', 1)[0]}
                </p>
                <Chip>
                  <span className="truncate">
                    {reply.customerId
                      ? (clientName(reply.customerId) ?? 'One client')
                      : 'All clients'}
                  </span>
                </Chip>
              </div>
              {canEditSavedReply(scopeKey, reply.customerId) && (
                <div className="flex items-center gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Edit ${reply.title}`}
                    onClick={() => setEditing(reply)}
                  >
                    Edit
                  </Button>
                  <Button
                    size="sm"
                    variant="danger-ghost"
                    aria-label={`Delete ${reply.title}`}
                    disabled={busyId !== null}
                    onClick={() => void remove(reply)}
                  >
                    Delete
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {hasShared && (
        <p className="text-muted-foreground text-xs">
          Replies for all clients can be changed when “All clients” is picked at the top.
        </p>
      )}
      <Modal
        open={editing !== null}
        title={editing === 'new' ? 'New saved reply' : 'Edit saved reply'}
        onClose={() => setEditing(null)}
      >
        {editing && (
          <ReplyForm
            scopeKey={scopeKey}
            reply={editing === 'new' ? null : editing}
            clientName={editing === 'new' ? pickedName : clientName(editing.customerId)}
            onClose={() => setEditing(null)}
            onSaved={async () => {
              setEditing(null);
              await mutate();
            }}
          />
        )}
      </Modal>
    </Card>
  );
}

function ReplyForm({
  scopeKey,
  reply,
  clientName,
  onClose,
  onSaved,
}: {
  scopeKey: string;
  reply: OwnedSavedReply | null;
  /** Whose reply this is; undefined = for all clients. */
  clientName: string | undefined;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  // The form keeps the client it was opened for, also when another one is picked meanwhile.
  const [openedFor] = useState(scopeKey);
  const [title, setTitle] = useState(reply?.title ?? '');
  const [body, setBody] = useState(reply?.body ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const isShared = reply ? reply.customerId === null : !clientName;

  function insert(variable: SavedReplyVariable) {
    const field = bodyRef.current;
    if (!field) return;
    const text = `{${variable}}`;
    const caret = field.selectionStart + text.length;
    const next = body.slice(0, field.selectionStart) + text + body.slice(field.selectionEnd);
    if (next.length > SAVED_REPLY_BODY_MAX) return;
    setBody(next);
    requestAnimationFrame(() => {
      field.focus();
      field.setSelectionRange(caret, caret);
    });
  }

  async function submit() {
    if (!title.trim() || !body.trim()) {
      setError('Write a title and a text.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await saveSavedReply(openedFor, { title: title.trim(), body: body.trim() }, reply?.id);
      await onSaved();
    } catch (err) {
      setError(errorText(err, 'Could not save'));
      setSaving(false);
    }
  }

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <Field label="Title" hint="Only your team sees this.">
        <Input
          value={title}
          maxLength={SAVED_REPLY_TITLE_MAX}
          placeholder="Price"
          onChange={(event) => setTitle(event.target.value)}
        />
      </Field>
      <div className="space-y-1.5">
        <Field label="Text">
          <textarea
            ref={bodyRef}
            value={body}
            maxLength={SAVED_REPLY_BODY_MAX}
            placeholder="Hi {name}, thanks for asking. Our prices start at…"
            onChange={(event) => setBody(event.target.value)}
            className="border-border bg-surface text-foreground placeholder:text-muted-foreground focus:border-primary min-h-32 w-full rounded-lg border px-3 py-2 text-sm"
          />
        </Field>
        <div role="group" aria-label="Put in" className="flex flex-wrap items-center gap-1.5">
          <span className="text-muted-foreground text-xs">Put in:</span>
          {VARIABLE_BUTTONS.map(({ variable, label }) => (
            <Button key={variable} size="sm" variant="secondary" onClick={() => insert(variable)}>
              {label}
            </Button>
          ))}
        </div>
      </div>
      {body.trim() && (
        <div className="space-y-1.5">
          <h3 className="text-sm font-medium">Example</h3>
          <p className="bg-surface-muted max-h-48 overflow-y-auto rounded-lg px-3 py-2 text-sm [overflow-wrap:anywhere] whitespace-pre-wrap">
            {fillSavedReply(body, {
              contactName: 'Asha',
              clientName: clientName ?? 'Blue Lotus',
              userName: 'Riya',
            })}
          </p>
        </div>
      )}
      <p className="text-muted-foreground text-xs">
        {isShared
          ? 'This reply is for all clients.'
          : `This reply is only for ${clientName ?? 'one client'}.`}
      </p>
      {error && <ErrorLine>{error}</ErrorLine>}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving}>
          {saving ? 'Saving…' : 'Save reply'}
        </Button>
      </div>
    </form>
  );
}

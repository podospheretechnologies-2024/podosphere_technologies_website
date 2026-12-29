'use client';

import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Modal } from '@/shared/components/ui/modal';
import { cn } from '@/shared/lib/cn';
import { SOURCE_LIMITS } from '../../../config/research';
import { useAction } from '../../../hooks/use-ai-team';
import { useFocusBack } from '../../../hooks/use-focus-back';
import { useResearchSource } from '../../../hooks/use-research-data';
import { errorText } from '../../../lib/ai-team.client';
import { editBase, isClash } from '../../../lib/edit-clash';
import { editSource } from '../../../lib/research-data.client';
import { Problem, TextField } from '../../ai-team/team-ui';
import { Empty } from '../../growth/growth-ui';
import { SavedNow } from '../saved-now';
import { PHONE_FIELD } from './add-source';

const LEAVE = 'Close without saving? Your changes will be lost.';

interface SourceDialogProps {
  clientId: string;
  id: string;
  canDraft: boolean;
  onChanged: () => Promise<unknown>;
  onClose: () => void;
}

/** Shows what was kept. Every title can be changed, and the text of a note. */
export function SourceDialog({ clientId, id, canDraft, onChanged, onClose }: SourceDialogProps) {
  const { data, error: loadError, mutate } = useResearchSource(clientId, id);
  const [title, setTitle] = useState<string | null>(null);
  const [text, setText] = useState<string | null>(null);
  /** The version on screen when the first letter was typed. */
  const [started, setStarted] = useState<{ title: string; text: string } | null>(null);
  const [isRefused, setIsRefused] = useState(false);
  const { busy, error, run } = useAction<'save'>();
  useFocusBack();

  const savedNow = { title: data?.title ?? '', text: data?.text ?? '' };
  const { base, isNewer } = editBase(started ?? savedNow, savedNow, isRefused);

  const change = {
    ...(title !== null && title !== base.title ? { title } : {}),
    ...(text !== null && text !== base.text ? { text } : {}),
  };
  const isChanged = Object.keys(change).length > 0;
  const isEmpty = text !== null && !text.trim();

  function type(set: (value: string) => void, value: string) {
    if (!started) setStarted(savedNow);
    set(value);
  }

  async function save() {
    const saved = await run('save', async () => {
      try {
        await editSource(clientId, id, { ...change, was: base });
      } catch (saveError) {
        if (isClash(saveError)) {
          await Promise.all([mutate(), onChanged()]).catch(() => undefined);
          setIsRefused(true);
        }
        throw saveError;
      }
      await Promise.all([mutate(), onChanged()]).catch(() => undefined);
    });
    if (saved) onClose();
  }

  return (
    <Modal
      open
      size="lg"
      title={data?.title ?? 'Open'}
      onClose={onClose}
      mayClose={() => !isChanged || window.confirm(LEAVE)}
    >
      {!data ? (
        loadError ? (
          <Problem>{errorText(loadError)}</Problem>
        ) : (
          <Empty>Loading…</Empty>
        )
      ) : (
        <form
          className={cn('space-y-4', PHONE_FIELD)}
          onSubmit={(event) => {
            event.preventDefault();
            if (isChanged && !isEmpty && !busy) void save();
          }}
        >
          {canDraft && (
            <TextField
              label="Title"
              value={title ?? data.title}
              onChange={(value) => type(setTitle, value)}
              maxLength={SOURCE_LIMITS.title}
            />
          )}
          {canDraft && data.kind === 'NOTE' ? (
            <TextField
              label="Note"
              value={text ?? data.text}
              onChange={(value) => type(setText, value)}
              rows={12}
              maxLength={SOURCE_LIMITS.text}
            />
          ) : (
            <div className="space-y-1">
              <h3 className="text-sm font-medium">
                {data.kind === 'NOTE' ? 'Note' : 'Text that was read'}
              </h3>
              <div
                tabIndex={0}
                role="region"
                aria-label="Text"
                className="border-border bg-surface-muted focus-visible:outline-primary max-h-[50vh] overflow-y-auto rounded-lg border p-3 text-sm break-words whitespace-pre-wrap focus-visible:outline-2"
              >
                {data.text}
              </div>
            </div>
          )}
          <Problem>{error}</Problem>
          {isNewer && (
            <SavedNow
              parts={[
                ['Title', base.title],
                ...(data.kind === 'NOTE' ? [['Note', base.text] as const] : []),
              ]}
              onTake={() => {
                setStarted(null);
                setTitle(null);
                setText(null);
              }}
            />
          )}
          {canDraft && (
            <div className="flex justify-end">
              <Button type="submit" disabled={busy !== null || !isChanged || isEmpty}>
                {busy ? 'Saving…' : 'Save'}
              </Button>
            </div>
          )}
        </form>
      )}
    </Modal>
  );
}

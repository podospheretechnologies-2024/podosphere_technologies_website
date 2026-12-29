'use client';

import { FileUp, Link2, PenLine, type LucideIcon } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { cn } from '@/shared/lib/cn';
import { SOURCE_FILE_ACCEPT, SOURCE_LIMITS } from '../../../config/research';
import { useAction } from '../../../hooks/use-ai-team';
import { useLeaveWarning } from '../../../hooks/use-leave-warning';
import { addFile, addLink, addNote } from '../../../lib/research-data.client';
import { Problem, TextField } from '../../ai-team/team-ui';
import { Empty } from '../../growth/growth-ui';

type Choice = 'note' | 'link' | 'file';

const CHOICES: { id: Choice; label: string; hint: string; icon: LucideIcon }[] = [
  { id: 'note', label: 'Write a note', hint: 'Or paste a text', icon: PenLine },
  { id: 'link', label: 'Add a link', hint: 'A page of a website', icon: Link2 },
  { id: 'file', label: 'Choose a file', hint: 'PDF, CSV, TXT or MD, up to 15 MB', icon: FileUp },
];

/** Text of 16 px, else an iPhone zooms into the field. */
export const PHONE_FIELD = 'max-sm:[&_input]:text-base max-sm:[&_textarea]:text-base';

interface AddSourceProps {
  clientId: string;
  isFull: boolean;
  onChanged: () => Promise<unknown>;
}

/** Three big choices. A form opens under them; a file goes up as soon as it is chosen. */
export function AddSource({ clientId, isFull, onChanged }: AddSourceProps) {
  const [open, setOpen] = useState<Choice | null>(null);
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [link, setLink] = useState('');
  const [file, setFile] = useState<{ name: string; done: number } | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  const { busy, error, run, setError } = useAction<Choice>();
  const fileInput = useRef<HTMLInputElement>(null);
  const buttons = useRef(new Map<Choice, HTMLButtonElement>());
  const form = useRef<HTMLFormElement>(null);
  const formId = useId();
  useLeaveWarning(text.trim().length > 0);

  useEffect(() => {
    if (open) form.current?.querySelector<HTMLElement>('input, textarea')?.focus();
  }, [open]);

  function choose(choice: Choice) {
    setError(null);
    setAdded(null);
    if (choice === 'file') {
      setOpen(null);
      fileInput.current?.click();
    } else {
      setOpen(open === choice ? null : choice);
    }
  }

  async function add(choice: Choice, work: () => Promise<unknown>, said: string) {
    setAdded(null);
    const isAdded = await run(choice, async () => {
      await work();
      // It is saved; a list that does not load again must not look like it was not.
      await onChanged().catch(() => undefined);
    });
    if (!isAdded) return false;
    setAdded(said);
    setOpen(null);
    // A moment later: the button is switched off until the page is drawn again.
    setTimeout(() => buttons.current.get(choice)?.focus());
    return true;
  }

  async function submit() {
    if (open === 'note') {
      if (await add('note', () => addNote(clientId, { title, text }), 'The note was added.')) {
        setTitle('');
        setText('');
      }
    } else if (await add('link', () => addLink(clientId, link), 'The page was read and added.')) {
      setLink('');
    }
  }

  async function upload(chosen: File) {
    if (chosen.size > SOURCE_LIMITS.fileBytes) {
      setError('This file is too large. The limit is 15 MB.');
      return;
    }
    setFile({ name: chosen.name, done: 0 });
    await add(
      'file',
      () =>
        addFile(clientId, chosen, {
          onProgress: (done) => setFile({ name: chosen.name, done }),
        }),
      `${chosen.name} was read and added.`
    );
    setFile(null);
  }

  if (isFull) {
    return (
      <Empty>
        That is the most for one client ({SOURCE_LIMITS.count}). Remove something to add more.
      </Empty>
    );
  }

  const isReady = open === 'note' ? text.trim().length > 0 : link.trim().length > 0;
  return (
    <div className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-3">
        {CHOICES.map(({ id, label, hint, icon: Icon }) => (
          <button
            key={id}
            type="button"
            ref={(element) => {
              if (element) buttons.current.set(id, element);
              else buttons.current.delete(id);
            }}
            disabled={busy !== null}
            aria-expanded={id === 'file' ? undefined : open === id}
            aria-controls={id !== 'file' && open === id ? formId : undefined}
            onClick={() => choose(id)}
            className={cn(
              'focus-visible:outline-primary flex min-h-16 items-center gap-3 rounded-xl border px-4 py-3 text-left transition focus-visible:outline-2 disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none',
              open === id ? 'border-primary bg-primary/10' : 'border-border hover:bg-surface-muted'
            )}
          >
            <Icon aria-hidden className="text-primary size-5 shrink-0" />
            <span className="min-w-0">
              <span className="block text-sm font-semibold">{label}</span>
              <span className="text-muted-foreground block text-xs">{hint}</span>
            </span>
          </button>
        ))}
      </div>
      <input
        ref={fileInput}
        type="file"
        accept={SOURCE_FILE_ACCEPT}
        className="hidden"
        aria-hidden
        tabIndex={-1}
        onChange={(event) => {
          const chosen = event.target.files?.[0];
          // The same file can be chosen again after a problem.
          event.target.value = '';
          if (chosen) void upload(chosen);
        }}
      />

      {(open === 'note' || open === 'link') && (
        <form
          ref={form}
          id={formId}
          className={cn('border-border space-y-3 rounded-xl border p-3', PHONE_FIELD)}
          onSubmit={(event) => {
            event.preventDefault();
            if (isReady && !busy) void submit();
          }}
        >
          {open === 'note' ? (
            <>
              <TextField
                label="Note"
                value={text}
                onChange={setText}
                rows={6}
                maxLength={SOURCE_LIMITS.text}
                placeholder="They want more orders for the gift boxes before Diwali. Delivery only inside Rajasthan."
              />
              <TextField
                label="Title (optional)"
                value={title}
                onChange={setTitle}
                maxLength={SOURCE_LIMITS.title}
                hint="Left empty, the first words are used."
              />
            </>
          ) : (
            <TextField
              label="Link"
              value={link}
              onChange={setLink}
              maxLength={2000}
              placeholder="brand.com/about"
              hint="One page is read, not the whole website. Pages behind a login cannot be read."
            />
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy !== null || !isReady}>
              {open === 'note'
                ? busy
                  ? 'Adding…'
                  : 'Add note'
                : busy
                  ? 'Reading the page…'
                  : 'Read and add'}
            </Button>
            <Button
              variant="ghost"
              disabled={busy !== null}
              onClick={() => {
                buttons.current.get(open)?.focus();
                setOpen(null);
                setError(null);
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      )}

      <p role="status" className="text-muted-foreground text-sm break-words empty:hidden">
        {file
          ? file.done < 1
            ? `Uploading ${file.name}… ${Math.round(file.done * 100)}%`
            : `Reading ${file.name}…`
          : added}
      </p>
      <Problem>{error}</Problem>
    </div>
  );
}

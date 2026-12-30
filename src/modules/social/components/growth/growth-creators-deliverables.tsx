'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import {
  DELIVERABLE_KINDS,
  DELIVERABLE_STATUSES,
  DISCLOSURES,
  kindLabel,
} from '../../config/creators';
import type { MediaFormat } from '../../config/media';
import { revalidateMediaLibrary, uploadMediaFile, validateMediaFile } from '../../lib/media.client';
import type { CreatorDeliverable } from '../../types/creators';
import { dayText, useAction, useEdits } from './creators-shared';
import { growthCall } from './growth-api';
import type { SectionProps } from './growth-creators-drawer';
import { DisclosureNote, SaveRow } from './growth-creators-sections';
import { Empty, ErrorLine, Field, selectClass } from './growth-ui';

const FILE_TYPES = 'image/*,video/mp4';

function options(list: readonly { id: string; label: string }[]) {
  return list.map(({ id, label }) => (
    <option key={id} value={id}>
      {label}
    </option>
  ));
}

/** What the library should take the file for. A reel has to be a video. */
function formatOf(kind: string, file: File): MediaFormat {
  if (kind === 'story') return 'story';
  return kind === 'reel' && file.type.startsWith('video/') ? 'reel' : 'post';
}

const LABELS = {
  kind: 'Type',
  status: 'Status',
  dueDate: 'Due',
  postUrl: 'Link to the post',
  postedAt: 'Posted on',
  disclosure: 'Ad label',
};
const PERMISSION_LABELS = {
  allowed: 'May be used',
  scope: 'What for',
  proof: 'How they said yes',
  until: 'Until',
};

/** A saved value as the form shows it. */
function savedText(key: keyof typeof LABELS, value: string): string {
  if (key === 'postUrl' || !value) return value;
  if (key === 'dueDate' || key === 'postedAt') return dayText(value);
  const list = { kind: DELIVERABLE_KINDS, status: DELIVERABLE_STATUSES, disclosure: DISCLOSURES };
  return list[key].find(({ id }) => id === value)?.label ?? value;
}

/** The changed fields as the server takes them: an emptied date is null, and only a post has a day. */
export function deliverableBody(
  changes: Partial<Record<keyof typeof LABELS, string>>,
  isPosted: boolean
) {
  const { dueDate, postedAt, ...others } = changes;
  return {
    ...others,
    ...(dueDate === undefined ? {} : { dueDate: dueDate || null }),
    ...(postedAt === undefined || !isPosted ? {} : { postedAt: postedAt || null }),
  };
}

function permissionText({ reuse, file, canDraft }: CreatorDeliverable): string {
  if (!reuse.allowed) return 'not written down';
  const until = reuse.until ? `until ${dayText(reuse.until)}` : 'no end date';
  return file && !file.gone && !canDraft ? `ended, was ${until}` : until;
}

type PermissionProps = {
  row: CreatorDeliverable & { file: NonNullable<CreatorDeliverable['file']> };
  clientName: string;
  canEdit: boolean;
  isBusy: boolean;
  /** Sends the change; false when it was refused. */
  onSave: (body: object) => Promise<boolean>;
  onUnsaved: (isUnsaved: boolean) => void;
};

/**
 * What the creator allows for this one file. The card makes a new form for another file, so nothing
 * typed for the old one can be saved for the new one.
 */
function PermissionForm({ row, clientName, canEdit, isBusy, onSave, onUnsaved }: PermissionProps) {
  const { reuse, file } = row;
  const saved = {
    allowed: reuse.allowed,
    scope: reuse.scope ?? '',
    proof: reuse.proof ?? '',
    until: reuse.until ?? '',
  };
  const { form, set, isChanged, conflicts, clear, takeSaved } = useEdits(saved, onUnsaved);
  const { allowed, scope, proof, until } = form;
  const savedText = (key: keyof typeof saved) => {
    if (key === 'allowed') return saved.allowed ? 'yes' : 'no';
    return key === 'until' && saved.until ? dayText(saved.until) : String(saved[key]);
  };
  const save = async () => {
    const isSaved = await onSave({
      reuse: allowed
        ? { allowed, mediaId: file.id, scope, proof, until: until || null }
        : { allowed, mediaId: file.id },
    });
    if (isSaved) clear();
  };
  return (
    <details className="bg-surface-muted rounded-lg">
      <summary className="cursor-pointer px-3 py-2 text-sm">
        Permission to use the file:{' '}
        <span className="text-muted-foreground">{permissionText(row)}</span>
      </summary>
      <form
        aria-label="Permission to use the file"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <fieldset disabled={!canEdit || isBusy} className="flex min-w-0 flex-col gap-3 px-3 pb-3">
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={allowed}
              onChange={(e) => set('allowed', e.target.checked)}
            />
            The creator allows {clientName} to use this file
          </label>
          {allowed && (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={PERMISSION_LABELS.scope}>
                <Input
                  required
                  value={scope}
                  maxLength={255}
                  placeholder="Our own Instagram, no ads"
                  onChange={(e) => set('scope', e.target.value)}
                />
              </Field>
              <Field label={PERMISSION_LABELS.proof}>
                <Input
                  required
                  value={proof}
                  maxLength={255}
                  placeholder="WhatsApp message, 3 Jan"
                  onChange={(e) => set('proof', e.target.value)}
                />
              </Field>
              <Field label="Until (empty = no end agreed)">
                <Input type="date" value={until} onChange={(e) => set('until', e.target.value)} />
              </Field>
            </div>
          )}
          {reuse.recordedAt && (
            <p className="text-muted-foreground text-xs">
              Written down {reuse.recordedBy && `by ${reuse.recordedBy} `}on{' '}
              {dayText(reuse.recordedAt)}. It counts for this file only.
            </p>
          )}
          {canEdit && (
            <SaveRow
              label="Save permission"
              {...{ isBusy, isChanged }}
              conflicts={conflicts.map((key) => ({
                label: PERMISSION_LABELS[key],
                value: savedText(key),
              }))}
              onTakeSaved={() => takeSaved(conflicts)}
            />
          )}
        </fieldset>
      </form>
    </details>
  );
}

function DeliverableCard({
  row,
  number,
  panel,
  onChanged,
  onUnsaved,
}: Omit<SectionProps, 'collab'> & { row: CreatorDeliverable; number: number }) {
  const { reuse, file } = row;
  const saved = {
    kind: row.kind as string,
    dueDate: row.dueDate ?? '',
    status: row.status as string,
    postUrl: row.postUrl ?? '',
    postedAt: row.postedAt ?? '',
    disclosure: row.disclosure as string,
  };
  const { form, set, changes, isChanged, conflicts, clear, takeSaved } = useEdits(
    saved,
    (isUnsaved) => onUnsaved(`deliverables:${row.id}`, isUnsaved)
  );
  const [isPermissionUnsaved, setIsPermissionUnsaved] = useState(false);
  const { isBusy, error, run } = useAction(onChanged);
  const [isUploading, setIsUploading] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<{ channel: string } | null>(null);
  const path = `/creators/deliverables/${row.id}`;
  const isPosted = form.status === 'posted';
  const name = `${kindLabel(row.kind)} ${number}`;

  const patch = (body: object) => growthCall(path, 'PATCH', { ...body, updatedAt: row.updatedAt });
  const save = async () => {
    if (await run(() => patch(deliverableBody(changes, isPosted)))) clear();
  };
  const upload = (chosen: File) =>
    run(async () => {
      const format = formatOf(form.kind, chosen);
      const problem = validateMediaFile(chosen, format);
      if (problem) throw new Error(problem);
      setIsUploading(true);
      try {
        const { id } = await uploadMediaFile(chosen, format);
        await revalidateMediaLibrary();
        await patch({ mediaId: id });
      } finally {
        setIsUploading(false);
      }
    });
  const makeDraft = () =>
    run(async () => setDraft(await growthCall<{ channel: string }>(`${path}/draft`, 'POST')));

  return (
    <li className="border-border flex flex-col gap-3 rounded-xl border p-3">
      <form
        aria-label={name}
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <fieldset disabled={!panel.canEdit || isBusy} className="flex min-w-0 flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-sm font-semibold">{name}</h4>
            {panel.canApprove && (
              <Button
                size="sm"
                variant="danger-ghost"
                className="h-7"
                aria-label={`Delete ${name}`}
                onClick={() => {
                  if (window.confirm(`Delete ${name}? The file stays in the media library.`))
                    void run(() => growthCall(path, 'DELETE'));
                }}
              >
                Delete
              </Button>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Field label={LABELS.kind}>
              <select
                className={selectClass}
                value={form.kind}
                onChange={(e) => set('kind', e.target.value)}
              >
                {options(DELIVERABLE_KINDS)}
              </select>
            </Field>
            <Field label={LABELS.status}>
              <select
                className={selectClass}
                value={form.status}
                onChange={(e) => set('status', e.target.value)}
              >
                {options(DELIVERABLE_STATUSES)}
              </select>
            </Field>
            <Field label={LABELS.dueDate}>
              <Input
                type="date"
                value={form.dueDate}
                onChange={(e) => set('dueDate', e.target.value)}
              />
            </Field>
          </div>

          {isPosted && (
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="sm:col-span-3">
                <Field label={LABELS.postUrl}>
                  <Input
                    type="url"
                    value={form.postUrl}
                    placeholder="https://www.instagram.com/reel/…"
                    onChange={(e) => set('postUrl', e.target.value)}
                  />
                </Field>
              </div>
              <Field label={LABELS.postedAt}>
                <Input
                  type="date"
                  value={form.postedAt}
                  onChange={(e) => set('postedAt', e.target.value)}
                />
              </Field>
              <Field label={LABELS.disclosure}>
                <select
                  className={selectClass}
                  value={form.disclosure}
                  onChange={(e) => set('disclosure', e.target.value)}
                >
                  {options(DISCLOSURES)}
                </select>
              </Field>
              {row.postUrl && (
                <a
                  href={row.postUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-primary self-end pb-2.5 text-sm underline"
                >
                  Open the post
                </a>
              )}
            </div>
          )}
          {panel.canEdit && (
            <SaveRow
              {...{ isBusy, isChanged }}
              conflicts={conflicts.map((key) => ({
                label: LABELS[key],
                value: savedText(key, saved[key]),
              }))}
              onTakeSaved={() => takeSaved(conflicts)}
            />
          )}
        </fieldset>
      </form>

      <div className="border-border flex flex-wrap items-center gap-2 border-t pt-3 text-sm">
        <span className="min-w-0 break-all">
          File:{' '}
          {!file ? (
            <span className="text-muted-foreground">none yet</span>
          ) : file.url ? (
            <a
              href={file.url}
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary underline"
            >
              {file.name}
            </a>
          ) : (
            <span className="text-muted-foreground">deleted from the media library</span>
          )}
        </span>
        {panel.canEdit && (
          <>
            <input
              ref={picker}
              type="file"
              accept={FILE_TYPES}
              className="hidden"
              aria-label={`File of ${name}`}
              onChange={(e) => {
                const chosen = e.target.files?.[0];
                e.target.value = '';
                if (chosen) void upload(chosen);
              }}
            />
            <Button
              size="sm"
              variant="secondary"
              className="h-7"
              disabled={isBusy}
              onClick={() => picker.current?.click()}
            >
              {isUploading ? 'Uploading…' : file ? 'Replace' : 'Upload'}
            </Button>
            {reuse.allowed && (
              <span className="text-muted-foreground text-xs">
                Another file needs a new permission.
              </span>
            )}
          </>
        )}
      </div>
      {file && (
        <PermissionForm
          key={file.id}
          row={{ ...row, file }}
          clientName={panel.clientName}
          canEdit={panel.canEdit}
          isBusy={isBusy}
          onSave={(body) => run(() => patch(body))}
          onUnsaved={(isUnsaved) => {
            setIsPermissionUnsaved(isUnsaved);
            onUnsaved(`deliverables:${row.id}:permission`, isUnsaved);
          }}
        />
      )}
      {panel.canEdit && row.canDraft && (
        <Button
          size="sm"
          variant="secondary"
          className="self-start"
          disabled={isBusy || isChanged || isPermissionUnsaved}
          onClick={() => void makeDraft()}
        >
          Make a draft from it
        </Button>
      )}
      {draft && (
        <p role="status" className="text-success text-sm">
          Draft made for {draft.channel}. Nothing is scheduled.{' '}
          <Link href="/dashboard/social/calendar" className="underline">
            Open Calendar
          </Link>
        </p>
      )}
      <ErrorLine error={error} />
    </li>
  );
}

export function DeliverablesSection({ collab, panel, onChanged, onUnsaved }: SectionProps) {
  const [kind, setKind] = useState<string>('reel');
  const [dueDate, setDueDate] = useState('');
  const { isBusy, error, run } = useAction(onChanged);
  const add = async () => {
    const isAdded = await run(() =>
      growthCall(`/creators/collabs/${collab.id}/deliverables`, 'POST', {
        kind,
        dueDate: dueDate || null,
      })
    );
    if (isAdded) setDueDate('');
  };
  return (
    <div className="flex flex-col gap-4">
      <DisclosureNote />
      {collab.deliverables.length === 0 && (
        <Empty>Nothing listed yet. Add each reel, post or story with the day it is due.</Empty>
      )}
      <ul className="flex flex-col gap-3">
        {collab.deliverables.map((row, index) => (
          <DeliverableCard
            key={row.id}
            // "Reel 2" is the second reel, whatever stands between them.
            number={
              collab.deliverables.slice(0, index + 1).filter((other) => other.kind === row.kind)
                .length
            }
            {...{ row, panel, onChanged, onUnsaved }}
          />
        ))}
      </ul>
      {panel.canEdit && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
        >
          <Field label="Add">
            <select
              className={selectClass}
              value={kind}
              disabled={isBusy}
              onChange={(e) => setKind(e.target.value)}
            >
              {options(DELIVERABLE_KINDS)}
            </select>
          </Field>
          <Field label="Due (optional)">
            <Input
              type="date"
              value={dueDate}
              disabled={isBusy}
              onChange={(e) => setDueDate(e.target.value)}
            />
          </Field>
          <Button type="submit" variant="secondary" disabled={isBusy}>
            Add deliverable
          </Button>
          <ErrorLine error={error} />
        </form>
      )}
    </div>
  );
}

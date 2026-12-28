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
import { useMediaUpload } from '../../hooks/use-media-upload';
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

function permissionText({ reuse, file, canDraft }: CreatorDeliverable): string {
  if (!reuse.allowed) return 'not written down';
  const until = reuse.until ? `until ${dayText(reuse.until)}` : 'no end date';
  return file && !file.gone && !canDraft ? `ended, was ${until}` : until;
}

function DeliverableCard({
  row,
  number,
  panel,
  onChanged,
  onUnsaved,
}: Omit<SectionProps, 'collab'> & { row: CreatorDeliverable; number: number }) {
  const { reuse, file } = row;
  const { form, set, isChanged, clear } = useEdits(
    {
      kind: row.kind as string,
      dueDate: row.dueDate ?? '',
      status: row.status as string,
      postUrl: row.postUrl ?? '',
      postedAt: row.postedAt ?? '',
      disclosure: row.disclosure as string,
      allowed: reuse.allowed,
      scope: reuse.scope ?? '',
      proof: reuse.proof ?? '',
      until: reuse.until ?? '',
    },
    (isUnsaved) => onUnsaved(`deliverables:${row.id}`, isUnsaved)
  );
  const { isBusy, error, run } = useAction(onChanged);
  const { uploadFiles, progress } = useMediaUpload();
  const picker = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<{ channel: string } | null>(null);
  const path = `/creators/deliverables/${row.id}`;
  const isPosted = form.status === 'posted';
  const name = `${kindLabel(row.kind)} ${number}`;

  const save = async () => {
    const { allowed, scope, proof, until, ...rest } = form;
    const saved = await run(() =>
      growthCall(path, 'PATCH', {
        ...rest,
        dueDate: rest.dueDate || null,
        // Left empty, the server takes today.
        postedAt: isPosted && rest.postedAt ? rest.postedAt : undefined,
        // Only sent when it was looked at: another post starts at "Not checked" again.
        disclosure: form.disclosure === row.disclosure ? undefined : form.disclosure,
        reuse: allowed ? { allowed, scope, proof, until: until || null } : { allowed },
      })
    );
    if (saved) clear();
  };
  const upload = (chosen: File) =>
    run(async () => {
      const { uploaded, errors } = await uploadFiles([chosen], formatOf(form.kind, chosen));
      if (!uploaded[0]) throw new Error(errors[0] ?? 'The upload did not work');
      await growthCall(path, 'PATCH', { mediaId: uploaded[0].id });
    });
  const makeDraft = () =>
    run(async () => setDraft(await growthCall<{ channel: string }>(`${path}/draft`, 'POST')));

  return (
    <li className="border-border rounded-xl border p-3">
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
            <Field label="Type">
              <select
                className={selectClass}
                value={form.kind}
                onChange={(e) => set('kind', e.target.value)}
              >
                {options(DELIVERABLE_KINDS)}
              </select>
            </Field>
            <Field label="Status">
              <select
                className={selectClass}
                value={form.status}
                onChange={(e) => set('status', e.target.value)}
              >
                {options(DELIVERABLE_STATUSES)}
              </select>
            </Field>
            <Field label="Due">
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
                <Field label="Link to the post">
                  <Input
                    type="url"
                    value={form.postUrl}
                    placeholder="https://www.instagram.com/reel/…"
                    onChange={(e) => set('postUrl', e.target.value)}
                  />
                </Field>
              </div>
              <Field label="Posted on">
                <Input
                  type="date"
                  value={form.postedAt}
                  onChange={(e) => set('postedAt', e.target.value)}
                />
              </Field>
              <Field label="Ad label">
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

          <div className="flex flex-wrap items-center gap-2 text-sm">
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
                  onClick={() => picker.current?.click()}
                >
                  {progress ? 'Uploading…' : file ? 'Replace' : 'Upload'}
                </Button>
              </>
            )}
          </div>

          <details className="bg-surface-muted rounded-lg">
            <summary className="cursor-pointer px-3 py-2 text-sm">
              Permission to use the file:{' '}
              <span className="text-muted-foreground">{permissionText(row)}</span>
            </summary>
            <div className="flex flex-col gap-3 px-3 pb-3">
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={form.allowed}
                  onChange={(e) => set('allowed', e.target.checked)}
                />
                The creator allows {panel.clientName} to use this file
              </label>
              {form.allowed && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="What for">
                    <Input
                      required
                      value={form.scope}
                      maxLength={255}
                      placeholder="Our own Instagram, no ads"
                      onChange={(e) => set('scope', e.target.value)}
                    />
                  </Field>
                  <Field label="How they said yes">
                    <Input
                      required
                      value={form.proof}
                      maxLength={255}
                      placeholder="WhatsApp message, 3 Jan"
                      onChange={(e) => set('proof', e.target.value)}
                    />
                  </Field>
                  <Field label="Until (empty = no end agreed)">
                    <Input
                      type="date"
                      value={form.until}
                      onChange={(e) => set('until', e.target.value)}
                    />
                  </Field>
                </div>
              )}
              {reuse.recordedAt && (
                <p className="text-muted-foreground text-xs">
                  Written down {reuse.recordedBy && `by ${reuse.recordedBy} `}on{' '}
                  {dayText(reuse.recordedAt)}
                </p>
              )}
            </div>
          </details>

          {panel.canEdit && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <SaveRow isBusy={isBusy} isChanged={isChanged} error={null} />
              {row.canDraft && (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={isChanged}
                  onClick={() => void makeDraft()}
                >
                  Make a draft from it
                </Button>
              )}
            </div>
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
        </fieldset>
      </form>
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
      <DisclosureNote dealType={collab.dealType} />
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
            <select className={selectClass} value={kind} onChange={(e) => setKind(e.target.value)}>
              {options(DELIVERABLE_KINDS)}
            </select>
          </Field>
          <Field label="Due (optional)">
            <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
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

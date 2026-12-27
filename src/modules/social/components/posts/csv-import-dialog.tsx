'use client';

import { Download, FileSpreadsheet, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Modal } from '@/shared/components/ui/modal';
import { SegmentedControl } from '@/shared/components/ui/segmented-control';
import { cn } from '@/shared/lib/cn';
import { CSV_IMPORT_DEFAULT_TIMEZONE, type CsvImportMode } from '../../config/csv-import';
import { usePostRights } from '../../hooks/use-client-rights';
import {
  browserTimeZone,
  createCsvImport,
  csvImportButtonLabel,
  csvTemplate,
  previewCsvImport,
  previewForMode,
} from '../../lib/csv-import.client';
import type {
  CsvImportCreateResponse,
  CsvImportPreviewResponse,
  CsvImportRowPreview,
} from '../../types/csv-import';

const MODE_OPTIONS = [
  { value: 'draft', label: 'Save as drafts for review' },
  { value: 'schedule', label: 'Schedule to publish' },
] as const;

const MODE_TEXT: Record<CsvImportMode, { title: string; hint: string }> = {
  draft: {
    title: 'Import drafts from CSV',
    hint: 'Every row becomes a draft in the Calendar. Nothing is published until you approve it.',
  },
  schedule: {
    title: 'Schedule posts from CSV',
    hint: 'Every row is published by itself at its date and time. A client who approves posts is asked first.',
  },
};

interface CsvImportDialogProps {
  open: boolean;
  onClose: () => void;
  onImported: (result: CsvImportCreateResponse) => void;
}

function downloadTemplate() {
  const blob = new Blob([csvTemplate()], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'podo-social-csv-template.csv';
  anchor.click();
  URL.revokeObjectURL(url);
}

function toCreateRows(rows: CsvImportRowPreview[]) {
  return rows
    .filter((row) => row.valid && row.publishAt)
    .map((row) => ({
      rowIndex: row.rowIndex,
      publishAt: row.publishAt!,
      channelIds: row.channelIds,
      text: row.text,
      mediaUrls: row.mediaUrls,
      brief: row.brief,
    }));
}

export function CsvImportDialog({ open, onClose, onImported }: CsvImportDialogProps) {
  const { canPublish } = usePostRights();
  const inputRef = useRef<HTMLInputElement>(null);
  const [timeZone, setTimeZone] = useState(() => browserTimeZone());
  const [checked, setChecked] = useState<CsvImportPreviewResponse | null>(null);
  const [mode, setMode] = useState<CsvImportMode>('draft');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Closing resets the mode, but a check that was still running fills in its rows afterwards.
  const preview = previewForMode(checked, mode);

  function reset() {
    setChecked(null);
    setFile(null);
    setMode('draft');
    setError(null);
    setBusy(false);
  }

  function handleClose() {
    reset();
    onClose();
  }

  async function checkFile(nextFile: File, nextMode: CsvImportMode) {
    setBusy(true);
    setError(null);
    setFile(nextFile);
    try {
      const next = await previewCsvImport(
        nextFile,
        nextMode,
        timeZone || CSV_IMPORT_DEFAULT_TIMEZONE
      );
      setChecked(next);
    } catch (failure) {
      setChecked(null);
      setError(failure instanceof Error ? failure.message : 'Could not parse CSV');
    } finally {
      setBusy(false);
    }
  }

  function onFileChange(input: HTMLInputElement) {
    const nextFile = input.files?.[0];
    // Cleared so the same file can be picked again after it was corrected.
    input.value = '';
    if (nextFile) void checkFile(nextFile, mode);
  }

  // The two modes have different rules, so the rows are checked again.
  function onModeChange(nextMode: CsvImportMode) {
    if (nextMode === mode) return;
    setMode(nextMode);
    if (file) void checkFile(file, nextMode);
  }

  async function importValid() {
    if (!preview) return;
    const rows = toCreateRows(preview.rows);
    if (rows.length === 0) {
      setError('No valid rows to import. Fix errors and re-upload.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await createCsvImport(rows, preview.mode, preview.timeZone);
      onImported(result);
      handleClose();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Import failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      size="lg"
      title={MODE_TEXT[mode].title}
      description="Upload a CSV with date, time, channels and text. Media links and a brief are optional. Check the rows, then import the valid ones."
      onClose={handleClose}
    >
      <div className="space-y-4">
        <div className="space-y-1.5">
          {canPublish && (
            <SegmentedControl
              label="What to do with the rows"
              options={MODE_OPTIONS}
              value={mode}
              onChange={onModeChange}
              disabled={busy}
            />
          )}
          <p className="text-muted-foreground text-xs">{MODE_TEXT[mode].hint}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={downloadTemplate}>
            <Download className="size-3.5" />
            Download template
          </Button>
          <label className="text-muted-foreground flex items-center gap-2 text-sm">
            Time zone
            <input
              value={timeZone}
              onChange={(event) => setTimeZone(event.target.value)}
              className="border-border bg-surface h-8 w-44 rounded-md border px-2 text-sm"
              list="csv-import-timezones"
              aria-label="Time zone for schedule times"
            />
            <datalist id="csv-import-timezones">
              <option value="Asia/Kolkata" />
              <option value="UTC" />
              <option value="America/New_York" />
              <option value="Europe/London" />
            </datalist>
          </label>
        </div>

        <div className="border-border bg-surface-muted/40 flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed px-4 py-8">
          <FileSpreadsheet className="text-muted-foreground size-8" />
          <p className="text-muted-foreground max-w-md text-center text-sm">
            Columns: <code className="text-foreground">date</code>,{' '}
            <code className="text-foreground">time</code>,{' '}
            <code className="text-foreground">channels</code>,{' '}
            <code className="text-foreground">text</code>,{' '}
            <code className="text-foreground">media_url</code> (optional),{' '}
            <code className="text-foreground">brief</code> (optional, notes for the picture or
            video, never published). Channels may be names, @usernames, provider ids, or channel ids
            (comma-separated).
          </p>
          <input
            ref={inputRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={(event) => onFileChange(event.target)}
          />
          <Button
            type="button"
            variant="secondary"
            disabled={busy}
            onClick={() => inputRef.current?.click()}
          >
            <Upload className="size-3.5" />
            {file ? 'Replace CSV' : 'Upload CSV'}
          </Button>
          {file && <p className="text-muted-foreground text-xs">{file.name}</p>}
        </div>

        {error && (
          <div
            role="alert"
            className="border-danger/40 bg-danger/10 text-danger rounded-lg border p-3 text-sm"
          >
            {error}
          </div>
        )}

        {preview && (
          <div className="space-y-3">
            <div className="text-muted-foreground flex flex-wrap gap-3 text-xs">
              <span>
                Mapped:{' '}
                {[
                  preview.mapped.date && `date→${preview.mapped.date}`,
                  preview.mapped.time && `time→${preview.mapped.time}`,
                  preview.mapped.channels && `channels→${preview.mapped.channels}`,
                  preview.mapped.text && `text→${preview.mapped.text}`,
                  preview.mapped.mediaUrl && `media→${preview.mapped.mediaUrl}`,
                  preview.mapped.brief && `brief→${preview.mapped.brief}`,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
              <span className="text-success font-medium">{preview.validCount} valid</span>
              {preview.errorCount > 0 && (
                <span className="text-danger font-medium">{preview.errorCount} with errors</span>
              )}
              <span>TZ {preview.timeZone}</span>
            </div>

            <div className="border-border max-h-72 overflow-auto rounded-xl border">
              <table className="w-full min-w-[640px] text-left text-sm">
                <thead className="bg-surface-muted text-muted-foreground sticky top-0 text-xs uppercase">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Row</th>
                    <th className="px-3 py-2 font-semibold">When</th>
                    <th className="px-3 py-2 font-semibold">Channels</th>
                    <th className="px-3 py-2 font-semibold">Text</th>
                    <th className="px-3 py-2 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.map((row) => (
                    <tr
                      key={row.rowIndex}
                      className={cn(
                        'border-border border-t align-top',
                        !row.valid && 'bg-danger/5'
                      )}
                    >
                      <td className="px-3 py-2 tabular-nums">{row.rowIndex}</td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        {row.date ?? '—'} {row.time ?? ''}
                      </td>
                      <td className="px-3 py-2">
                        {row.channelNames.length
                          ? row.channelNames.join(', ')
                          : row.channels.join(', ') || '—'}
                      </td>
                      <td className="px-3 py-2">
                        <p className="line-clamp-2 max-w-xs">{row.text || '—'}</p>
                        {row.mediaUrls.length > 0 && (
                          <p className="text-muted-foreground mt-0.5 text-xs">
                            {row.mediaUrls.length} media URL
                            {row.mediaUrls.length === 1 ? '' : 's'}
                          </p>
                        )}
                        {row.brief && (
                          <p className="text-muted-foreground mt-0.5 line-clamp-2 max-w-xs text-xs">
                            Brief: {row.brief}
                          </p>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        {row.valid ? (
                          <span className="text-success text-xs font-medium">OK</span>
                        ) : (
                          <ul className="text-danger list-inside list-disc text-xs">
                            {row.errors.map((err) => (
                              <li key={err}>{err}</li>
                            ))}
                          </ul>
                        )}
                        {row.warnings.length > 0 && (
                          <ul className="text-warning list-inside list-disc text-xs">
                            {row.warnings.map((warning) => (
                              <li key={warning}>{warning}</li>
                            ))}
                          </ul>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={handleClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            type="button"
            onClick={() => void importValid()}
            disabled={busy || !preview || preview.validCount === 0}
          >
            {busy ? 'Working…' : csvImportButtonLabel(mode, preview?.validCount ?? null)}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

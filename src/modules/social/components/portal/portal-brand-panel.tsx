'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import { apiFetch, ApiError } from '@/shared/lib/fetcher';
import { portalPdfHelp } from '../../lib/unsupported-file';
import { PortalMediaTile, type PortalMediaTileItem } from './portal-media-tile';

type BrandField = {
  key: string;
  label: string;
  placeholder: string;
  long: boolean;
  value: string;
};

type BrandMedia = PortalMediaTileItem & { id: string };

type BrandDto = { fields: BrandField[]; media: BrandMedia[] };

export function PortalBrandPanel({
  canAct = true,
  chatOpen = false,
}: {
  canAct?: boolean;
  /** The client can write in the Chat tab. */
  chatOpen?: boolean;
}) {
  const [fields, setFields] = useState<BrandField[]>([]);
  const [media, setMedia] = useState<BrandMedia[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const data = await apiFetch<BrandDto>('/api/portal/brand');
      setFields(data.fields);
      setMedia(data.media);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load media library.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function onSave(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const body = Object.fromEntries(fields.map((field) => [field.key, field.value]));
      const data = await apiFetch<BrandDto>('/api/portal/brand', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      setFields(data.fields);
      setMedia(data.media);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save brand kit.');
    } finally {
      setSaving(false);
    }
  }

  async function onUpload(file: File | null) {
    if (!file || !canAct) return;
    const pdfHelp = portalPdfHelp(file, chatOpen);
    if (pdfHelp) {
      setError(pdfHelp);
      return;
    }
    setUploading(true);
    setError(null);
    try {
      await apiFetch('/api/portal/brand/media', {
        method: 'POST',
        headers: {
          'x-file-name': encodeURIComponent(file.name),
          'Content-Type': file.type || 'application/octet-stream',
        },
        body: file,
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
    }
  }

  if (loading) {
    return <p className="text-muted-foreground text-sm">Loading media…</p>;
  }

  return (
    <>
      <div className="mb-8">
        <h2 className="text-foreground text-2xl font-bold">Media</h2>
        <p className="text-muted-foreground mt-1">
          Your library of photos and videos, plus brand notes your agency uses.
        </p>
      </div>

      {error ? <p className="text-danger mb-4 text-sm">{error}</p> : null}

      <section className="mb-10">
        <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <h3 className="text-foreground text-lg font-semibold">Media library</h3>
          {canAct ? (
            <label className="border-border bg-surface text-foreground hover:bg-surface-muted inline-flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium sm:w-auto">
              <input
                type="file"
                accept="image/*,video/mp4"
                className="hidden"
                disabled={uploading}
                onChange={(event) => void onUpload(event.target.files?.[0] ?? null)}
              />
              {uploading ? 'Uploading…' : 'Upload'}
            </label>
          ) : (
            <button
              type="button"
              disabled
              className="border-border bg-surface-muted text-muted-foreground min-h-11 w-full cursor-not-allowed rounded-lg border px-3 py-2 text-sm font-medium sm:w-auto"
            >
              Upload
            </button>
          )}
        </div>

        {media.length === 0 ? (
          <div className="border-border bg-surface text-muted-foreground rounded-xl border p-12 text-center">
            No files in your library yet.
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
            {media.map((item) => (
              <PortalMediaTile key={item.id} item={item} />
            ))}
          </div>
        )}
      </section>

      <section>
        <h3 className="text-foreground mb-3 text-lg font-semibold">Brand kit</h3>
        <p className="text-muted-foreground mb-4 text-sm">
          Logo notes, colours, tone, and product details your agency can use.
        </p>
        <form onSubmit={onSave} className="space-y-4">
          <fieldset disabled={!canAct} className="space-y-4">
            {fields.map((field) => (
              <div key={field.key}>
                <label
                  htmlFor={field.key}
                  className="text-foreground mb-1.5 block text-sm font-medium"
                >
                  {field.label}
                </label>
                {field.long ? (
                  <textarea
                    id={field.key}
                    rows={3}
                    value={field.value}
                    placeholder={field.placeholder}
                    onChange={(event) =>
                      setFields((rows) =>
                        rows.map((row) =>
                          row.key === field.key ? { ...row, value: event.target.value } : row
                        )
                      )
                    }
                    className="border-border bg-surface w-full rounded-lg border px-3 py-2 text-sm"
                  />
                ) : (
                  <Input
                    id={field.key}
                    value={field.value}
                    placeholder={field.placeholder}
                    onChange={(event) =>
                      setFields((rows) =>
                        rows.map((row) =>
                          row.key === field.key ? { ...row, value: event.target.value } : row
                        )
                      )
                    }
                  />
                )}
              </div>
            ))}
          </fieldset>
          {canAct ? (
            <Button type="submit" disabled={saving}>
              {saving ? 'Saving…' : saved ? 'Saved' : 'Save brand kit'}
            </Button>
          ) : null}
        </form>
      </section>
    </>
  );
}

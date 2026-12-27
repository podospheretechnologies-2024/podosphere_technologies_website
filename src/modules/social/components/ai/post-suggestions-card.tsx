'use client';

import { useRef, useState } from 'react';
import useSWR from 'swr';
import { Button } from '@/shared/components/ui/button';
import { UNASSIGNED_CLIENT_SCOPE } from '@/shared/config/client-scope';
import { ApiError, fetcher } from '@/shared/lib/fetcher';
import { POST_HELPER_MAX_JOBS } from '../../config/post-helper';
import { useClientScope } from '../../hooks/use-client-scope';
import { postHelperUrl, uploadAnswers } from '../../lib/post-helper.client';
import type { PostHelperImport, PostHelperOverview } from '../../types/post-helper';

/**
 * Suggestions without an AI key: the posts go out as one file, an assistant writes the suggestions,
 * and they come back as a file. They are shown in the post editor and change no post.
 */
export function PostSuggestionsCard() {
  const { selectedClientId } = useClientScope();
  const hasClient = selectedClientId !== null && selectedClientId !== UNASSIGNED_CLIENT_SCOPE;

  return (
    <section className="border-border bg-surface space-y-4 rounded-2xl border p-4">
      <div>
        <h2 className="text-sm font-semibold">Suggestions for upcoming posts</h2>
        <p className="text-muted-foreground text-xs">
          Better captions, keywords and hashtags for each post, shown in the post editor. Download
          the file, let Claude write the suggestions, then put the answers file back. No post
          changes by itself.
        </p>
      </div>
      {hasClient ? (
        <Exchange key={selectedClientId} clientId={selectedClientId} />
      ) : (
        <p className="text-muted-foreground text-xs">Select a client first.</p>
      )}
    </section>
  );
}

function Exchange({ clientId }: { clientId: string }) {
  const { data, error, mutate } = useSWR<PostHelperOverview>(
    postHelperUrl('', clientId, { overview: '1' }),
    fetcher
  );
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [result, setResult] = useState<PostHelperImport | null>(null);

  async function upload(file: File) {
    setBusy(true);
    setUploadError(null);
    setResult(null);
    try {
      setResult(await uploadAnswers(clientId, file));
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Could not read the file');
    } finally {
      await mutate().catch(() => undefined);
      setBusy(false);
    }
  }

  if (error && !data) {
    const noAccess = error instanceof ApiError && [403, 404].includes(error.status);
    return (
      <p className={noAccess ? 'text-muted-foreground text-xs' : 'text-danger text-xs'}>
        {noAccess
          ? 'You need permission to edit drafts of this client.'
          : 'Could not load the posts.'}
      </p>
    );
  }
  if (!data) return <p className="text-muted-foreground text-xs">Loading…</p>;

  return (
    <div className="space-y-3">
      <p className="text-sm">
        {data.waiting === 0
          ? 'No upcoming post is waiting for suggestions.'
          : `${data.waiting} upcoming ${data.waiting === 1 ? 'post has' : 'posts have'} no suggestions yet.`}
        {data.waiting > POST_HELPER_MAX_JOBS &&
          ` One file holds ${POST_HELPER_MAX_JOBS}; the rest come in the next one.`}
        {data.instant &&
          ' This client has an AI key, so you can also press Suggest in the post editor.'}
      </p>
      <div className="flex flex-wrap gap-2">
        {data.waiting > 0 && (
          <a
            href={postHelperUrl('/work', clientId)}
            download
            className="border-border bg-surface hover:bg-surface-muted inline-flex h-8 items-center rounded-lg border px-3 text-sm font-medium transition"
          >
            Download the file
          </a>
        )}
        <Button
          variant="secondary"
          size="sm"
          disabled={busy}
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
            if (file) void upload(file);
          }}
        />
      </div>
      {uploadError && (
        <p role="alert" className="text-danger text-xs">
          {uploadError}
        </p>
      )}
      {result && (
        <div role="status" className="space-y-1 text-xs">
          <p>
            Suggestions saved for {result.stored} {result.stored === 1 ? 'post' : 'posts'}. Open a
            post in the calendar to see them.
          </p>
          {result.skipped.map((reason, index) => (
            <p key={index} className="text-warning break-words">
              Left out: {reason}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

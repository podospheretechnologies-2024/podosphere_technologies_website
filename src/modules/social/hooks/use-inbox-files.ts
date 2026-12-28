import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { INBOX_FILE_MAX, INBOX_FILE_TYPES, INBOX_FILES_MAX } from '../config/inbox';
import { errorText, uploadInboxFile } from '../lib/inbox.client';
import { UNSUPPORTED_FILE_HELP, unsupportedByName } from '../lib/unsupported-file';

export interface ReplyFile {
  id: string;
  name: string;
  status: 'uploading' | 'ready' | 'failed';
  /** Set once it is stored; the reply sends these. */
  token: string | null;
  /** Why it failed, or something to know before sending. */
  note: string | null;
}

/**
 * All the composer knows about files. Anything that offers this can take the place of the simple
 * chips, such as the shared upload tray.
 */
export interface ReplyFiles {
  files: ReplyFile[];
  /** A sentence about files that were not taken at all. */
  problem: string | null;
  add: (picked: File[]) => void;
  remove: (id: string) => void;
  /** After a send: leaves only the files with these tokens. */
  keepOnly: (tokens: string[]) => void;
}

/** Quick feedback in the browser; the server checks the real content. */
export function replyFileProblem(file: Pick<File, 'name' | 'type' | 'size'>): string | null {
  if (!(INBOX_FILE_TYPES as readonly string[]).includes(file.type)) {
    const known = unsupportedByName(file);
    return `${file.name}: ${
      known && known !== 'pdf'
        ? UNSUPPORTED_FILE_HELP[known]
        : 'only photos, MP4 videos and PDF files can be sent.'
    }`;
  }
  return file.size > INBOX_FILE_MAX ? `${file.name}: the file is larger than 25 MB.` : null;
}

/** Files for the next reply in one chat. Each is uploaded as soon as it is picked; none is sent. */
export function useInboxFiles(chatId: string): ReplyFiles {
  const [files, setFiles] = useState<ReplyFile[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const nextId = useRef(0);
  const count = useRef(0);
  useEffect(() => {
    count.current = files.length;
  }, [files.length]);

  const add = useCallback(
    (picked: File[]) => {
      const problems: string[] = [];
      const taken = picked.filter((file) => {
        const reason = replyFileProblem(file);
        if (reason) problems.push(reason);
        return !reason;
      });
      const room = Math.max(INBOX_FILES_MAX - count.current, 0);
      if (taken.length > room) problems.push(`Up to ${INBOX_FILES_MAX} files in one reply.`);
      setProblem(problems.join(' ') || null);

      const started = taken.slice(0, room).map((file) => {
        nextId.current += 1;
        return { id: String(nextId.current), file };
      });
      count.current += started.length;
      setFiles((current) => [
        ...current,
        ...started.map(({ id, file }): ReplyFile => ({
          id,
          name: file.name,
          status: 'uploading',
          token: null,
          note: null,
        })),
      ]);
      // One after the other: a phone connection should not carry ten videos at once.
      void (async () => {
        for (const { id, file } of started) {
          const result = await uploadInboxFile(chatId, file).then(
            ({ token, note }) => ({ status: 'ready' as const, token, note }),
            (error: unknown) => ({
              status: 'failed' as const,
              token: null,
              note: errorText(error, 'Could not upload this file.'),
            })
          );
          setFiles((current) =>
            current.map((entry) => (entry.id === id ? { ...entry, ...result } : entry))
          );
        }
      })();
    },
    [chatId]
  );

  const remove = useCallback((id: string) => {
    setProblem(null);
    setFiles((current) => current.filter((entry) => entry.id !== id));
  }, []);

  const keepOnly = useCallback((tokens: string[]) => {
    setProblem(null);
    setFiles((current) => current.filter(({ token }) => token !== null && tokens.includes(token)));
  }, []);

  return useMemo(
    () => ({ files, problem, add, remove, keepOnly }),
    [files, problem, add, remove, keepOnly]
  );
}

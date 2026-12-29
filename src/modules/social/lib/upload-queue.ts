/** The files of an upload tray: what each one is doing, and in which order they go out. */
export type UploadStatus =
  /** Can never be used here. It stays in view with the reason, and does not hold up the others. */
  'refused' | 'waiting' | 'uploading' | 'done' | 'failed';

export interface UploadEntry<R> {
  id: string;
  file: File;
  status: UploadStatus;
  /** From 0 to 1, while it uploads. */
  progress: number;
  /** Why it was refused or did not work. */
  problem: string | null;
  /** The same file was picked twice. That is allowed, but worth a word. */
  duplicate: boolean;
  /** What the server answered. */
  result: R | null;
}

export interface UploadQueue<R> {
  entries: UploadEntry<R>[];
  /** Names of files that did not fit any more in the last pick. */
  leftOut: string[];
}

export interface PickedFile {
  id: string;
  file: File;
  problem: string | null;
}

export type UploadAction<R> =
  | { type: 'add'; files: PickedFile[]; max: number }
  | { type: 'remove'; ids: string[] }
  | { type: 'move'; id: string; to: number }
  | { type: 'started'; id: string }
  | { type: 'progress'; id: string; progress: number }
  | { type: 'done'; id: string; result: R }
  | { type: 'failed'; id: string; problem: string }
  | { type: 'retry'; ids: string[] };

export const UPLOADS_AT_ONCE = 2;

export function emptyQueue<R>(): UploadQueue<R> {
  return { entries: [], leftOut: [] };
}

/** Everything that can go out: not the refused ones. */
export function usable<R>(entries: readonly UploadEntry<R>[]): UploadEntry<R>[] {
  return entries.filter((entry) => entry.status !== 'refused');
}

function isSameFile(a: File, b: File): boolean {
  return a.name === b.name && a.size === b.size && a.lastModified === b.lastModified;
}

function add<R>(queue: UploadQueue<R>, files: PickedFile[], max: number): UploadQueue<R> {
  const entries = [...queue.entries];
  const leftOut: string[] = [];
  let room = max - usable(entries).length;
  for (const { id, file, problem } of files) {
    if (!problem && room <= 0) {
      leftOut.push(file.name);
      continue;
    }
    if (!problem) room -= 1;
    entries.push({
      id,
      file,
      status: problem ? 'refused' : 'waiting',
      progress: 0,
      problem,
      duplicate: !problem && entries.some((entry) => isSameFile(entry.file, file)),
      result: null,
    });
  }
  return { entries, leftOut };
}

function move<R>(entries: UploadEntry<R>[], id: string, to: number): UploadEntry<R>[] {
  const from = entries.findIndex((entry) => entry.id === id);
  if (from < 0 || to < 0 || to >= entries.length || from === to) return entries;
  const next = [...entries];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved!);
  return next;
}

export function uploadQueue<R>(queue: UploadQueue<R>, action: UploadAction<R>): UploadQueue<R> {
  /** Changes one file, but only in the state this can happen in: late answers count for nothing. */
  const change = (id: string, from: UploadStatus, next: Partial<UploadEntry<R>>) => ({
    ...queue,
    entries: queue.entries.map((entry) =>
      entry.id === id && entry.status === from ? { ...entry, ...next } : entry
    ),
  });

  switch (action.type) {
    case 'add':
      return add(queue, action.files, action.max);
    case 'remove':
      return {
        entries: queue.entries.filter((entry) => !action.ids.includes(entry.id)),
        leftOut: [],
      };
    case 'move':
      return { ...queue, entries: move(queue.entries, action.id, action.to) };
    case 'started':
      return change(action.id, 'waiting', { status: 'uploading', progress: 0, problem: null });
    case 'progress':
      return change(action.id, 'uploading', { progress: action.progress });
    case 'done':
      return change(action.id, 'uploading', {
        status: 'done',
        progress: 1,
        result: action.result,
      });
    case 'failed':
      return change(action.id, 'uploading', {
        status: 'failed',
        progress: 0,
        problem: action.problem,
      });
    case 'retry':
      return {
        ...queue,
        entries: queue.entries.map((entry) =>
          entry.status === 'failed' && action.ids.includes(entry.id)
            ? { ...entry, status: 'waiting', problem: null }
            : entry
        ),
      };
  }
}

/** The files to start now, in the order they are shown and never more than `atOnce` at a time. */
export function nextUploads<R>(
  entries: readonly UploadEntry<R>[],
  atOnce = UPLOADS_AT_ONCE
): UploadEntry<R>[] {
  const running = entries.filter((entry) => entry.status === 'uploading').length;
  return entries
    .filter((entry) => entry.status === 'waiting')
    .slice(0, Math.max(0, atOnce - running));
}

/** How far everything together is, from 0 to 1. A large file counts for more than a small one. */
export function totalProgress<R>(entries: readonly UploadEntry<R>[]): number {
  const files = usable(entries);
  // An empty file still counts for something.
  const size = (entry: UploadEntry<R>) => entry.file.size + 1;
  const all = files.reduce((sum, entry) => sum + size(entry), 0);
  const sent = files.reduce((sum, entry) => sum + size(entry) * entry.progress, 0);
  return all === 0 ? 0 : sent / all;
}

/** Where the uploads stand once Send was pressed. */
export function sendState<R>(
  entries: readonly UploadEntry<R>[]
): 'nothing' | 'busy' | 'failed' | 'ready' {
  const files = usable(entries);
  if (files.length === 0) return 'nothing';
  if (files.some(({ status }) => status === 'waiting' || status === 'uploading')) return 'busy';
  return files.some(({ status }) => status === 'failed') ? 'failed' : 'ready';
}

/** The files that are gone once only a part went out: everything but what is `left`. */
export function sentIds<R>(entries: readonly UploadEntry<R>[], left: readonly R[]): string[] {
  return entries
    .filter(({ status, result }) => status === 'done' && result !== null && !left.includes(result))
    .map(({ id }) => id);
}

/** The answers of the server, in the order the files are shown. */
export function uploadResults<R>(entries: readonly UploadEntry<R>[]): R[] {
  return entries.flatMap((entry) =>
    entry.status === 'done' && entry.result !== null ? [entry.result] : []
  );
}

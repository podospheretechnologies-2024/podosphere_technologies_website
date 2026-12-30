'use client';

import { useEffect, useReducer, useRef } from 'react';
import type { UploadOptions } from '@/shared/lib/upload';
import {
  emptyQueue,
  nextUploads,
  uploadQueue,
  type PickedFile,
  type UploadAction,
  type UploadQueue,
} from '../lib/upload-queue';

export interface UploadTrayRules<R> {
  initialFiles: readonly File[];
  /** Sends one file to wherever this place keeps it. The server checks rights and limits. */
  upload: (file: File, options: Required<UploadOptions>, id: string) => Promise<R>;
  /** Why a file cannot be used here, before it is sent. */
  problem: (file: File) => string | null;
  /** How many files fit. */
  max: number;
  /** Uploads that run together. Fewer where the server has to hold each file in memory. */
  atOnce?: number;
  /** While this is off no new upload begins. */
  running: boolean;
}

/** The app's messages often begin with the file name, which the tray shows already. */
function withoutName(problem: string, name: string): string {
  const text = problem.startsWith(`${name}: `) ? problem.slice(name.length + 2) : problem;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The queue behind the upload tray: a few uploads at a time, each with its own state. */
export function useUploadTray<R>({
  initialFiles,
  upload,
  problem,
  max,
  atOnce,
  running,
}: UploadTrayRules<R>) {
  const toPicked = (files: readonly File[]): PickedFile[] =>
    files.map((file) => {
      const reason = problem(file);
      return {
        id: crypto.randomUUID(),
        file,
        problem: reason && withoutName(reason, file.name),
      };
    });

  const [queue, dispatch] = useReducer<UploadQueue<R>, null, [UploadAction<R>]>(
    uploadQueue,
    null,
    () => uploadQueue(emptyQueue<R>(), { type: 'add', files: toPicked(initialFiles), max })
  );
  const uploads = useRef(new Map<string, AbortController>());
  const latestUpload = useRef(upload);

  useEffect(() => {
    latestUpload.current = upload;
  });

  useEffect(() => {
    if (!running) return;
    for (const { id, file } of nextUploads(queue.entries, atOnce)) {
      if (uploads.current.has(id)) continue;
      const controller = new AbortController();
      uploads.current.set(id, controller);
      /** Reports back, unless the file was stopped or taken out in the meantime. */
      const report = (action: UploadAction<R>, isLast: boolean) => {
        if (uploads.current.get(id) !== controller) return;
        if (isLast) uploads.current.delete(id);
        dispatch(action);
      };
      dispatch({ type: 'started', id });
      latestUpload
        .current(
          file,
          {
            signal: controller.signal,
            onProgress: (progress) => report({ type: 'progress', id, progress }, false),
          },
          id
        )
        .then(
          (result) => report({ type: 'done', id, result }, true),
          (error: unknown) => {
            const text = error instanceof Error ? error.message : 'The upload did not work.';
            report({ type: 'failed', id, problem: withoutName(text, file.name) }, true);
          }
        );
    }
  }, [running, queue.entries, atOnce]);

  useEffect(() => {
    const open = uploads.current;
    return () => {
      for (const controller of open.values()) controller.abort();
      open.clear();
    };
  }, []);

  function stop(id: string) {
    const controller = uploads.current.get(id);
    uploads.current.delete(id);
    controller?.abort();
  }

  return {
    entries: queue.entries,
    leftOut: queue.leftOut,
    /** Puts files at the end. Answers with the id of the first new one. */
    add(files: readonly File[]): string | undefined {
      const picked = toPicked(files);
      dispatch({ type: 'add', files: picked, max });
      return picked[0]?.id;
    },
    remove(ids: string[]) {
      ids.forEach(stop);
      dispatch({ type: 'remove', ids });
    },
    move(id: string, to: number) {
      dispatch({ type: 'move', id, to });
    },
    cancel(id: string) {
      stop(id);
      dispatch({ type: 'failed', id, problem: 'You stopped this upload.' });
    },
    retry(ids: string[]) {
      dispatch({ type: 'retry', ids });
    },
  };
}

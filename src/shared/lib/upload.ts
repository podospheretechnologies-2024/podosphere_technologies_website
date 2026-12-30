import { ApiError } from './fetcher';

export interface UploadOptions {
  /** How much has left the browser, from 0 to 1. */
  onProgress?: (done: number) => void;
  signal?: AbortSignal;
}

function readBody(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * Posts one file as the request body. Like `apiFetch`, with the same errors, but it can tell how
 * far the upload is, which `fetch` cannot.
 */
export function uploadFile<T>(
  url: string,
  file: File,
  headers: Record<string, string> = {},
  { onProgress, signal }: UploadOptions = {}
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const stopped = () => reject(new DOMException('Upload stopped', 'AbortError'));
    if (signal?.aborted) {
      stopped();
      return;
    }

    const request = new XMLHttpRequest();
    const stop = () => request.abort();
    request.open('POST', url);
    request.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
    for (const [name, value] of Object.entries(headers)) request.setRequestHeader(name, value);

    request.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress?.(event.loaded / event.total);
    };
    request.onload = () => {
      const body = readBody(request.responseText);
      if (request.status >= 200 && request.status < 300) {
        resolve((request.status === 204 ? undefined : body) as T);
        return;
      }
      const error = (body as { error?: string } | null)?.error;
      reject(new ApiError(request.status, error ?? `Request failed (${request.status})`, body));
    };
    request.onerror = () =>
      reject(new Error('The upload was cut off. Check your internet and try again.'));
    request.onabort = stopped;
    request.onloadend = () => signal?.removeEventListener('abort', stop);

    signal?.addEventListener('abort', stop);
    request.send(file);
  });
}

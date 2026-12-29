import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { withGeminiFile } from './gemini-file';

const VIDEO = new Blob(['a small film']);
const UPLOAD_TO = 'https://generativelanguage.googleapis.com/upload/v1beta/files?upload_id=1';

/** A stand-in for Google. `states`: what the file says each time it is asked. */
function google({ uploadUrl = UPLOAD_TO, states = ['ACTIVE'], uploadStatus = 200 } = {}) {
  const calls: { method: string; url: string; headers: Headers; body: unknown }[] = [];
  let name = '';
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? 'GET';
      calls.push({ method, url, headers: new Headers(init.headers), body: init.body });
      if (method === 'DELETE') return new Response('{}');
      const file = () => ({
        name,
        uri: `https://generativelanguage.googleapis.com/v1beta/${name}`,
        state: states.length > 1 ? states.shift() : states[0],
      });
      if (method === 'GET') return Response.json(file());
      if (url === uploadUrl) return Response.json({ file: file() }, { status: uploadStatus });
      name = JSON.parse(String(init.body)).file.name;
      return new Response('{}', { headers: { 'x-goog-upload-url': uploadUrl } });
    })
  );
  return calls;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Lets the pauses between two looks pass at once. */
async function run<T>(work: Promise<T>): Promise<T> {
  work.catch(() => undefined);
  await vi.runAllTimersAsync();
  return work;
}

describe('withGeminiFile', () => {
  it('uploads, waits until Google can read it, works, and deletes it', async () => {
    const calls = google({ states: ['PROCESSING', 'PROCESSING', 'ACTIVE'] });
    const work = vi.fn(async (uri: string) => uri);
    const uri = await run(withGeminiFile('key', VIDEO, 'video/mp4', work));
    expect(calls.map(({ method }) => method)).toEqual(['POST', 'POST', 'GET', 'GET', 'DELETE']);
    const [start, upload, , , remove] = calls;
    expect(start.headers.get('x-goog-upload-header-content-length')).toBe(String(VIDEO.size));
    expect(start.headers.get('x-goog-api-key')).toBe('key');
    expect(upload.headers.get('x-goog-upload-command')).toBe('upload, finalize');
    expect(upload.body).toBe(VIDEO);
    expect(remove.url).toBe(uri);
    expect(work).toHaveBeenCalledOnce();
  });

  it('deletes it when the AI does not answer, and passes the reason on', async () => {
    const calls = google();
    const work = () => Promise.reject(new Error('no answer'));
    await expect(run(withGeminiFile('key', VIDEO, 'video/mp4', work))).rejects.toThrow('no answer');
    expect(calls.at(-1)?.method).toBe('DELETE');
  });

  it('deletes it when the upload went wrong halfway', async () => {
    const calls = google({ uploadStatus: 500 });
    await expect(
      run(withGeminiFile('key', VIDEO, 'video/mp4', async () => 1))
    ).rejects.toMatchObject({ status: 502 });
    expect(calls.at(-1)?.method).toBe('DELETE');
  });

  it('says in words that Google cannot read the file', async () => {
    google({ states: ['PROCESSING', 'FAILED'] });
    await expect(
      run(withGeminiFile('key', VIDEO, 'video/mp4', async () => 1))
    ).rejects.toMatchObject({ status: 422 });
  });

  it('gives up when the file is never ready', async () => {
    const calls = google({ states: ['PROCESSING'] });
    await expect(
      run(withGeminiFile('key', VIDEO, 'video/mp4', async () => 1))
    ).rejects.toMatchObject({ status: 504 });
    expect(calls.at(-1)?.method).toBe('DELETE');
  });

  it('sends the video to no other host', async () => {
    for (const uploadUrl of [
      'https://evil.example/upload',
      'https://googleapis.com.evil.example/',
      'https://evilgoogleapis.com/',
      'http://generativelanguage.googleapis.com/upload',
    ]) {
      const calls = google({ uploadUrl });
      await expect(
        run(withGeminiFile('key', VIDEO, 'video/mp4', async () => 1))
      ).rejects.toMatchObject({ status: 502 });
      expect(calls).toHaveLength(1);
    }
  });
});

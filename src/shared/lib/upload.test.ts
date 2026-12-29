import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from './fetcher';
import { uploadFile } from './upload';

class FakeRequest {
  static last: FakeRequest;
  headers: Record<string, string> = {};
  upload: { onprogress?: (event: object) => void } = {};
  status = 0;
  responseText = '';
  sent: unknown;
  onload?: () => void;
  onerror?: () => void;
  onabort?: () => void;
  onloadend?: () => void;
  open = vi.fn();
  constructor() {
    FakeRequest.last = this;
  }
  setRequestHeader(name: string, value: string) {
    this.headers[name] = value;
  }
  send(body: unknown) {
    this.sent = body;
  }
  abort() {
    this.onabort?.();
    this.onloadend?.();
  }
  answer(status: number, body: string) {
    this.status = status;
    this.responseText = body;
    this.onload?.();
    this.onloadend?.();
  }
}

const file = new File(['abc'], 'a.jpg', { type: 'image/jpeg' });

beforeEach(() => vi.stubGlobal('XMLHttpRequest', FakeRequest));
afterEach(() => vi.unstubAllGlobals());

describe('uploadFile', () => {
  it('sends the file with its headers, tells the progress and gives the answer', async () => {
    const onProgress = vi.fn();
    const done = uploadFile('/api/x', file, { 'X-File-Name': 'a.jpg' }, { onProgress });
    const request = FakeRequest.last;
    expect(request.open).toHaveBeenCalledWith('POST', '/api/x');
    expect(request.headers).toEqual({ 'Content-Type': 'image/jpeg', 'X-File-Name': 'a.jpg' });
    expect(request.sent).toBe(file);
    request.upload.onprogress?.({ lengthComputable: true, loaded: 1, total: 4 });
    expect(onProgress).toHaveBeenCalledWith(0.25);
    request.answer(201, '{"id":"1"}');
    await expect(done).resolves.toEqual({ id: '1' });
  });

  it('fails like every other request of the app', async () => {
    const signedOut = uploadFile('/api/x', file);
    FakeRequest.last.answer(401, '{"error":"Please log in"}');
    await expect(signedOut).rejects.toBeInstanceOf(ApiError);
    await expect(signedOut).rejects.toMatchObject({ status: 401, message: 'Please log in' });

    const gateway = uploadFile('/api/x', file);
    FakeRequest.last.answer(502, '<html>');
    await expect(gateway).rejects.toMatchObject({ status: 502, message: 'Request failed (502)' });

    const offline = uploadFile('/api/x', file);
    FakeRequest.last.onerror?.();
    await expect(offline).rejects.toThrow(/internet/);
  });

  it('can be stopped, also before it starts', async () => {
    const controller = new AbortController();
    const running = uploadFile('/api/x', file, {}, { signal: controller.signal });
    controller.abort();
    await expect(running).rejects.toMatchObject({ name: 'AbortError' });
    await expect(
      uploadFile('/api/x', file, {}, { signal: controller.signal })
    ).rejects.toMatchObject({ name: 'AbortError' });
  });
});

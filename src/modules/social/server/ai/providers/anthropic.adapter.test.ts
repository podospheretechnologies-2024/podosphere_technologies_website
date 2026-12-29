import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

vi.mock('server-only', () => ({}));

import { anthropicStructured } from './anthropic.adapter';

const fetchMock = vi.fn();
const answer = (text: string, stop_reason = 'end_turn') =>
  Response.json({
    id: 'msg-1',
    type: 'message',
    role: 'assistant',
    model: 'claude-test',
    content: [{ type: 'text', text }],
    stop_reason,
    stop_sequence: null,
    usage: { input_tokens: 7, output_tokens: 16000 },
  });
const ask = (isLong = false) =>
  anthropicStructured(
    { provider: 'anthropic', model: 'claude-test', apiKey: `key-${Math.random()}` } as never,
    {
      system: ['You write posts.'],
      task: 'Write a post',
      input: 'shoes',
      effort: 'low',
      schema: z.object({ text: z.string() }),
      schemaName: 'test',
      isLong,
    } as never
  );

describe('anthropicStructured', () => {
  beforeEach(() => vi.stubGlobal('fetch', fetchMock));
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('gives back the answer in the asked format', async () => {
    fetchMock.mockImplementation(async () => answer('{"text":"Hello"}'));
    expect((await ask()).outcome).toEqual({ kind: 'ok', parsed: { text: 'Hello' } });
  });

  it('keeps what an answer cost that is in another format or was cut off', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    fetchMock.mockImplementation(async () => answer('Sorry, here is your post'));
    expect((await ask()).outcome).toEqual({ kind: 'empty' });
    fetchMock.mockImplementation(async () => answer('{"text":"Hel', 'max_tokens'));
    expect(await ask()).toMatchObject({
      outcome: { kind: 'too-long' },
      usage: { inputTokens: 7, outputTokens: 16000 },
    });
  });

  it('asks once for a long answer, also when it takes too long', async () => {
    vi.useFakeTimers();
    fetchMock.mockReset().mockImplementation(
      (_url, { signal }: RequestInit) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(new DOMException('', 'AbortError')));
        })
    );
    const asking = expect(ask(true)).rejects.toMatchObject({ status: 504 });
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
    await asking;
    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
});

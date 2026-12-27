import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

vi.mock('server-only', () => ({}));

import { anthropicStructured } from './anthropic.adapter';

const fetchMock = vi.fn();
const answer = (text: string) =>
  Response.json({
    id: 'msg-1',
    type: 'message',
    role: 'assistant',
    model: 'claude-test',
    content: [{ type: 'text', text }],
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: { input_tokens: 1, output_tokens: 1 },
  });
const ask = () =>
  anthropicStructured(
    { provider: 'anthropic', model: 'claude-test', apiKey: `key-${Math.random()}` } as never,
    {
      system: ['You write posts.'],
      task: 'Write a post',
      input: 'shoes',
      effort: 'low',
      schema: z.object({ text: z.string() }),
      schemaName: 'test',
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

  it('says that the answer was not usable when it is in another format', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    fetchMock.mockImplementation(async () => answer('Sorry, here is your post'));
    await expect(ask()).rejects.toMatchObject({
      status: 502,
      message: 'The AI did not return a usable answer. Try again.',
    });
  });
});

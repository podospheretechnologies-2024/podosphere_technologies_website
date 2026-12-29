import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

vi.mock('server-only', () => ({}));

import { geminiStructured } from './gemini.adapter';
import type { StructuredAsk } from './types';

const CONFIG = { provider: 'gemini' as const, apiKey: 'key', model: 'gemini-3-flash-preview' };
const ASK: StructuredAsk = {
  system: ['Rules'],
  task: 'Task',
  input: 'Input',
  effort: 'medium',
  schema: z.object({ text: z.string() }),
  schemaName: 'test',
};

async function sent(ask: StructuredAsk) {
  const fetch = vi.fn<typeof globalThis.fetch>(async () =>
    Response.json({ candidates: [{ content: { parts: [{ text: '{"text":"hi"}' }] } }] })
  );
  vi.stubGlobal('fetch', fetch);
  const { outcome } = await geminiStructured(CONFIG, ask);
  expect(outcome).toEqual({ kind: 'ok', parsed: { text: 'hi' } });
  return String(fetch.mock.calls[0][1]?.body);
}

afterEach(() => vi.unstubAllGlobals());

const SCHEMA = '{"type":"OBJECT","properties":{"text":{"type":"STRING"}},"required":["text"]}';
const TEXT_PART = String.raw`{"text":"Task\n\n<input>\nInput\n</input>"}`;

describe('what Gemini is sent', () => {
  it('is the same as before when there is no video', async () => {
    expect(await sent(ASK)).toBe(
      `{"systemInstruction":{"parts":[{"text":"Rules"}]},"contents":[{"role":"user","parts":[${TEXT_PART}]}],"generationConfig":{"responseMimeType":"application/json","responseSchema":${SCHEMA}}}`
    );
  });

  it('has the video before the text, at a resolution where small words can be read', async () => {
    const video = { uri: 'https://example.com/files/1', mimeType: 'video/mp4', fps: 2 };
    const body = JSON.parse(await sent({ ...ASK, video }));
    expect(body.contents[0].parts).toEqual([
      {
        fileData: { mimeType: 'video/mp4', fileUri: 'https://example.com/files/1' },
        videoMetadata: { fps: 2 },
      },
      JSON.parse(TEXT_PART),
    ]);
    expect(body.generationConfig.mediaResolution).toBe('MEDIA_RESOLUTION_HIGH');
  });
});

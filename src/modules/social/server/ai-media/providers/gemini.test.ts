import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => ({}) }));

import { findVideo, geminiMedia } from './gemini';
import { AiMediaError } from './types';
import { pcmToWav, wavSeconds } from './wav';

const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);
afterEach(() => fetchMock.mockReset());

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const voice = { script: 'Namaste', voiceId: 'Kore', style: 'warm', maxTokens: 100 };
const clip = { prompt: 'A shop', seconds: 8, shape: 'portrait' as const, reference: null };

async function failure(work: Promise<unknown>): Promise<AiMediaError> {
  const error = await work.then(
    () => null,
    (reason: unknown) => reason
  );
  expect(error).toBeInstanceOf(AiMediaError);
  return error as AiMediaError;
}

describe('voice', () => {
  it('returns the WAV as it is and wraps raw sound', async () => {
    const wav = pcmToWav(Buffer.alloc(48_000), 24_000);
    const audio = (data: Buffer, mimeType: string) =>
      json({
        candidates: [{ content: { parts: [{ inlineData: { mimeType, data: data.toString('base64') } }] } }],
      });
    fetchMock.mockResolvedValueOnce(audio(wav, 'audio/wav'));
    expect(await geminiMedia.makeVoice('key', 'tts', voice)).toEqual(wav);

    fetchMock.mockResolvedValueOnce(audio(Buffer.alloc(48_000), 'audio/L16;rate=24000'));
    expect(wavSeconds(await geminiMedia.makeVoice('key', 'tts', voice))).toBe(1);
    // The key goes in a header, never in the address.
    expect(fetchMock.mock.calls[0][0]).not.toContain('key=');
  });

  it('does not count a refusal, but counts an answer without sound', async () => {
    fetchMock.mockResolvedValueOnce(json({ error: { message: 'quota' } }, 429));
    expect((await failure(geminiMedia.makeVoice('key', 'tts', voice))).charged).toBe(false);
    fetchMock.mockResolvedValueOnce(json({ candidates: [] }));
    expect((await failure(geminiMedia.makeVoice('key', 'tts', voice))).charged).toBe(true);
    fetchMock.mockResolvedValueOnce(json({ candidates: [{ finishReason: 'MAX_TOKENS' }] }));
    const cut = await failure(geminiMedia.makeVoice('key', 'tts', voice));
    expect(cut.message).toMatch(/too long/);
    expect(cut.charged).toBe(true);
    fetchMock.mockRejectedValueOnce(new Error('socket'));
    expect((await failure(geminiMedia.makeVoice('key', 'tts', voice))).charged).toBe(true);
  });
});

describe('clip', () => {
  it('waits for the file and opens it by its id only', async () => {
    fetchMock
      .mockResolvedValueOnce(
        json({
          steps: [
            {
              type: 'model_output',
              content: [{ type: 'video', uri: 'https://evil.example/files/abc-1:download' }],
            },
          ],
        })
      )
      .mockResolvedValueOnce(json({ state: 'ACTIVE' }))
      .mockResolvedValueOnce(new Response('mp4'));
    const body = await geminiMedia.makeClip('key', 'omni', clip);
    expect(await new Response(body).text()).toBe('mp4');
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
      'https://generativelanguage.googleapis.com/v1beta/interactions',
      'https://generativelanguage.googleapis.com/v1beta/files/abc-1',
      'https://generativelanguage.googleapis.com/v1beta/files/abc-1:download?alt=media',
    ]);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({
      input: 'A shop',
      response_format: { duration: '8s', aspect_ratio: '9:16', resolution: '720p' },
    });
  });

  it('counts a clip that was made but could not be fetched', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ output: { type: 'video', uri: 'x/files/abc' } }))
      .mockResolvedValueOnce(json({}, 403));
    expect((await failure(geminiMedia.makeClip('key', 'omni', clip))).charged).toBe(true);
  });

  it('finds inline video too and ignores empty parts', () => {
    expect(findVideo({ steps: [{ type: 'video' }, { type: 'video', data: 'AAA' }] })).toEqual({
      data: 'AAA',
      uri: null,
    });
    expect(findVideo({ steps: [{ type: 'text', text: 'no' }] })).toBeNull();
  });
});

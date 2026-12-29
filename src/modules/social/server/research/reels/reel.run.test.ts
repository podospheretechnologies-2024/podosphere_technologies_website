import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const study = vi.hoisted(() => ({ value: {} as object }));
const settings = vi.hoisted(() => ({ resolveGeminiKey: vi.fn(), resolveTextConfig: vi.fn() }));
const askAI = vi.hoisted(() => vi.fn());
const openPrivate = vi.hoisted(() => vi.fn());
vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => ({ GEMINI_MODEL: 'gemini-env' }) }));
vi.mock('../../ai/ai-settings.service', () => ({ aiSettingsService: settings }));
vi.mock('../../ai/claude.client', () => ({ askAI }));
vi.mock('../../storage/storage.factory', () => ({ getStorage: () => ({ openPrivate }) }));
vi.mock('./reel.store', () => ({
  NO_VIDEO_LEFT: 'gone',
  studyOfJob: async () => study.value,
  videoKey: ({ fileKey }: { fileKey: string | null }) => fileKey,
}));

import type { SocialAiTeamJob } from '@/generated/prisma/client';
import { runReel } from './reel.run';

const JOB = { organizationId: 'o1', customerId: 'c1', subject: 'reel:s1' } as SocialAiTeamJob;
const fetch = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  study.value = { fileKey: 'a.mp4', seconds: 75, caption: 'Brew it' };
  settings.resolveGeminiKey.mockResolvedValue({ apiKey: 'key', source: 'client' });
  settings.resolveTextConfig.mockResolvedValue({ provider: 'openai', model: 'gpt' });
  openPrivate.mockResolvedValue(new Blob(['film']));
  askAI.mockResolvedValue({
    summary: 'Tea.',
    language: '',
    hook: { until: 2, what: '', why: '' },
    shots: [
      {
        from: 0,
        to: 75,
        seen: 'Tea',
        camera: '',
        screenText: '',
        spoken: '',
        sound: '',
        purpose: '',
      },
    ],
    audio: { voice: '', music: '', effects: '' },
    callToAction: '',
    whyItWorks: [],
  });
  const address = 'https://generativelanguage.googleapis.com/v1beta/files/1';
  fetch.mockImplementation(async (url: string) =>
    url.includes('/upload/') && !url.includes('upload_id')
      ? new Response('{}', { headers: { 'x-goog-upload-url': `${url}?upload_id=1` } })
      : Response.json({ file: { uri: address, state: 'ACTIVE' } })
  );
  vi.stubGlobal('fetch', fetch);
});
afterEach(() => vi.unstubAllGlobals());

it('lets Gemini watch, whatever writes the texts of this client', async () => {
  const breakdown = await runReel(JOB);
  expect(breakdown).toMatchObject({ seconds: 75, pace: { cuts: 0 } });
  expect(askAI.mock.calls[0][0]).toMatchObject({
    scope: { organizationId: 'o1', customerIds: ['c1'] },
    config: { provider: 'gemini', apiKey: 'key', model: 'gemini-env' },
    video: { fps: 1, mimeType: 'video/mp4' },
    brandKit: 'omit',
  });
  expect(fetch.mock.calls.at(-1)?.[1].method).toBe('DELETE');

  settings.resolveTextConfig.mockResolvedValue({ provider: 'gemini', model: 'gemini-picked' });
  study.value = { fileKey: 'a.mp4', seconds: 20, caption: null };
  await runReel(JOB);
  expect(askAI.mock.calls[1][0]).toMatchObject({
    config: { model: 'gemini-picked' },
    video: { fps: 2 },
  });
});

it('sends nothing to Google without a key or without the video', async () => {
  settings.resolveGeminiKey.mockResolvedValue(null);
  await expect(runReel(JOB)).rejects.toMatchObject({ status: 422 });
  study.value = { fileKey: null, seconds: 20 };
  await expect(runReel(JOB)).rejects.toMatchObject({ status: 409 });
  expect(fetch).not.toHaveBeenCalled();
});

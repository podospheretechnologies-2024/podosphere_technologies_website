import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/audit.service', () => ({ logAudit: vi.fn() }));
vi.mock('../ai/ai-settings.service', () => ({ aiSettingsService: { resolveGeminiKey: vi.fn() } }));
vi.mock('../ai/brand-kit.service', () => ({ brandKitService: { get: vi.fn() } }));
vi.mock('../media/media.repository', () => ({ mediaRepository: { findUsable: vi.fn() } }));
vi.mock('../media/media.service', () => ({ mediaService: { upload: vi.fn(), remove: vi.fn() } }));
vi.mock('../media/platform-resize', () => ({ bufferToReadableStream: vi.fn() }));
vi.mock('../storage/local-file-response', () => ({ createLocalFileResponse: vi.fn() }));
vi.mock('../storage/storage.factory', () => {
  const storage = { save: vi.fn(), read: vi.fn(), remove: vi.fn() };
  return { getStorage: () => storage };
});
vi.mock('./ai-media.queue', () => ({ enqueueAiMedia: vi.fn() }));
vi.mock('./providers', async () => {
  const provider = {
    id: 'gemini',
    voiceModel: () => 'tts',
    clipModel: () => 'omni',
    makeVoice: vi.fn(),
    makeClip: vi.fn(),
  };
  return { currentProvider: provider, providerById: () => provider };
});
vi.mock('@/shared/lib/prisma', () => {
  const prisma: Record<string, unknown> = {
    $queryRaw: vi.fn(),
    socialAiMediaJob: {
      aggregate: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      findMany: vi.fn(),
      findFirst: vi.fn(),
      findUniqueOrThrow: vi.fn(),
    },
    socialAiConsent: { findFirst: vi.fn() },
    socialCustomer: { updateMany: vi.fn() },
  };
  prisma.$transaction = vi.fn((work: (tx: unknown) => unknown) => work(prisma));
  return { prisma };
});

import { prisma } from '@/shared/lib/prisma';
import { clipCostUsd, maxVoiceSeconds, maxVoiceTokens, voiceCostUsd } from '../../config/ai-media';
import { aiSettingsService } from '../ai/ai-settings.service';
import { mediaRepository } from '../media/media.repository';
import { mediaService } from '../media/media.service';
import { getStorage } from '../storage/storage.factory';
import { detectRecording } from './ai-consent.service';
import { enqueueAiMedia } from './ai-media.queue';
import { runAiMediaJob } from './ai-media.run';
import { makeClipSchema } from './ai-media.schema';
import { aiMediaClient, aiMediaService } from './ai-media.service';
import { clipPrompt } from './clip-prompt';
import { currentProvider } from './providers';
import { AiMediaError } from './providers/types';
import { pcmToWav } from './providers/wav';

type Mock = ReturnType<typeof vi.fn>;
const db = prisma as unknown as { $queryRaw: Mock } & Record<string, Record<string, Mock>>;
const jobs = db.socialAiMediaJob;
const client = aiMediaClient({ organizationId: 'org', customerIds: ['c1'] });
const dec = (value: number) => ({ toNumber: () => value });
const script = 'Sirf ads chalana kaafi nahi.';
const voiceBody = { script, voiceId: 'Kore', style: 'calm', shownCostUsd: voiceCostUsd(script) };
const clipBody = {
  prompt: 'A shop owner packs an order',
  seconds: 8 as const,
  shape: 'portrait' as const,
  shownCostUsd: clipCostUsd(8),
};

function month(limitUsd: number, spentUsd: number) {
  db.$queryRaw.mockResolvedValue([{ limitUsd }]);
  jobs.aggregate.mockResolvedValue({ _sum: { costUsd: dec(spentUsd) } });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(aiSettingsService.resolveGeminiKey).mockResolvedValue({ apiKey: 'key', source: 'client' });
  vi.mocked(enqueueAiMedia).mockResolvedValue({} as never);
  jobs.create.mockImplementation(({ data }: { data: Record<string, unknown> }) => ({
    ...data,
    id: 'job1',
    status: 'QUEUED',
    costUsd: dec(data.costUsd as number),
    seconds: null,
    createdAt: new Date(),
  }));
  jobs.updateMany.mockResolvedValue({ count: 1 });
});

describe('starting a paid run', () => {
  it('needs one client', () => {
    expect(() => aiMediaClient({ organizationId: 'org', customerIds: 'all' })).toThrow(/single client/);
  });

  it('is off until an admin sets a limit', async () => {
    month(0, 0);
    await expect(aiMediaService.makeVoice(client, 'u', voiceBody)).rejects.toThrow(/off for this client/);
    expect(enqueueAiMedia).not.toHaveBeenCalled();
  });

  it('stops at the monthly limit and books the cost before the run', async () => {
    month(1, 0.5);
    await expect(aiMediaService.makeClip(client, 'u', clipBody)).rejects.toThrow(/over the client/);
    month(1, 0.4);
    await aiMediaService.makeClip(client, 'u', clipBody);
    expect(jobs.create.mock.calls[0][0].data).toMatchObject({ customerId: 'c1', costUsd: clipCostUsd(8) });
    expect(enqueueAiMedia).toHaveBeenCalledWith('job1');
  });

  it('refuses a price higher than the one on the button', async () => {
    month(10, 0);
    await expect(
      aiMediaService.makeVoice(client, 'u', { ...voiceBody, shownCostUsd: 0 })
    ).rejects.toThrow(/price has changed/);
  });

  it('gives the cost back when the run cannot be queued', async () => {
    month(10, 0);
    vi.mocked(enqueueAiMedia).mockRejectedValue(new Error('redis'));
    await expect(aiMediaService.makeVoice(client, 'u', voiceBody)).rejects.toThrow(/could not be started/);
    expect(jobs.updateMany.mock.calls[0][0].data).toMatchObject({ status: 'FAILED', costUsd: 0 });
  });
});

describe('the price', () => {
  it('leaves room for numbers that are spoken as many words', () => {
    // Ten digits read one by one take about 6 seconds at most.
    expect(maxVoiceSeconds('98765')).toBeGreaterThanOrEqual(3);
    expect(maxVoiceTokens(script)).toBe(maxVoiceSeconds(script) * 25);
    expect(voiceCostUsd(script, maxVoiceSeconds(script))).toBe(voiceCostUsd(script));
  });
});

describe('real people', () => {
  it('must be declared for every reference picture', () => {
    const withPicture = { ...clipBody, referenceMediaId: 'm1' };
    expect(makeClipSchema.safeParse(withPicture).success).toBe(false);
    expect(makeClipSchema.safeParse({ ...withPicture, realPerson: true }).success).toBe(false);
    expect(makeClipSchema.safeParse({ ...withPicture, realPerson: false }).success).toBe(true);
  });

  it('need an approved consent of this client', async () => {
    month(10, 0);
    vi.mocked(mediaRepository.findUsable).mockResolvedValue({ type: 'IMAGE' } as never);
    db.socialAiConsent.findFirst.mockResolvedValue(null);
    const body = { ...clipBody, referenceMediaId: 'm1', realPerson: true, consentId: 'k1' };
    await expect(aiMediaService.makeClip(client, 'u', body)).rejects.toThrow(/not approved/);
    expect(db.socialAiConsent.findFirst.mock.calls[0][0].where).toEqual({
      id: 'k1',
      kind: 'PHOTO',
      organizationId: 'org',
      customerId: 'c1',
      status: 'APPROVED',
    });
  });

  it('cannot be saved in a video after the consent is withdrawn', async () => {
    jobs.findMany.mockResolvedValue([{ consent: { status: 'WITHDRAWN', personName: 'Ravi' } }]);
    await expect(
      aiMediaService.saveVideo(client, ['j1'], { fileName: 'a.mp4', body: null })
    ).rejects.toThrow(/Ravi/);
    expect(mediaService.upload).not.toHaveBeenCalled();
  });

  it('do not stay in a video when the consent is withdrawn during the upload', async () => {
    jobs.findMany.mockResolvedValueOnce([{ consent: { status: 'APPROVED', personName: 'Ravi' } }]);
    jobs.findMany.mockResolvedValueOnce([{ consent: { status: 'WITHDRAWN', personName: 'Ravi' } }]);
    vi.mocked(mediaService.upload).mockResolvedValueOnce({ id: 'm9' } as never);
    await expect(
      aiMediaService.saveVideo(client, ['j1'], { fileName: 'a.mp4', body: null })
    ).rejects.toThrow(/Ravi/);
    expect(mediaService.remove).toHaveBeenCalledWith(client.scope, 'm9');
  });

  it('are not shown any more after the consent is withdrawn', async () => {
    jobs.findFirst.mockResolvedValue({
      status: 'READY',
      fileKey: 'k.mp4',
      consent: { status: 'WITHDRAWN' },
    });
    await expect(aiMediaService.file(client, 'j1', null)).rejects.toThrow(/consent back/);
  });

  it('are never invented to look like someone', () => {
    const options = {
      seconds: 8,
      shape: 'portrait' as const,
      dialogue: null,
      dialogueLanguage: null,
      referenceMediaId: null,
    };
    expect(clipPrompt('A shop', options, false)).toMatch(/no real or famous person/);
  });
});

describe('saving the video', () => {
  it('marks it as AI-made and only takes finished runs of this client', async () => {
    jobs.findMany.mockResolvedValue([{ consent: null }]);
    await aiMediaService.saveVideo(client, ['j1'], { fileName: 'a.mp4', body: null });
    expect(vi.mocked(mediaService.upload).mock.calls[0][0]).toMatchObject({ aiGenerated: true, format: 'reel' });
    jobs.findMany.mockResolvedValue([]);
    await expect(
      aiMediaService.saveVideo(client, ['other'], { fileName: 'a.mp4', body: null })
    ).rejects.toThrow(/not found/);
  });
});

describe('the worker', () => {
  const row = {
    id: 'job1',
    organizationId: 'org',
    customerId: 'c1',
    kind: 'VOICE',
    provider: 'gemini',
    model: 'tts',
    prompt: script,
    options: { voiceId: 'Kore', style: 'calm' },
    consentId: null,
    costUsd: dec(0.01),
  };

  it('does a run once, even when the queue hands it out twice', async () => {
    jobs.updateMany.mockResolvedValue({ count: 0 });
    await runAiMediaJob('job1');
    expect(currentProvider.makeVoice).not.toHaveBeenCalled();
  });

  it('writes the real cost of the voice', async () => {
    jobs.findUniqueOrThrow.mockResolvedValue(row);
    vi.mocked(currentProvider.makeVoice).mockResolvedValue(pcmToWav(Buffer.alloc(96_000), 24_000));
    vi.mocked(getStorage().save).mockResolvedValue({ key: 'k.wav', url: '' });
    await runAiMediaJob('job1');
    expect(jobs.update.mock.calls[0][0].data).toMatchObject({
      status: 'READY',
      seconds: 2,
      fileKey: 'k.wav',
      costUsd: voiceCostUsd(script, 2),
    });
  });

  it('keeps the cost unless the service clearly refused', async () => {
    jobs.findUniqueOrThrow.mockResolvedValue(row);
    vi.mocked(currentProvider.makeVoice).mockRejectedValueOnce(new AiMediaError('No quota', false));
    await runAiMediaJob('job1');
    expect(jobs.update.mock.calls[0][0].data).toMatchObject({ status: 'FAILED', costUsd: 0 });
    vi.mocked(currentProvider.makeVoice).mockRejectedValueOnce(new Error('boom'));
    vi.spyOn(console, 'error').mockImplementationOnce(() => undefined);
    await runAiMediaJob('job1');
    expect(jobs.update.mock.calls[1][0].data).not.toHaveProperty('costUsd');
  });

  it('checks the consent again right before the run', async () => {
    jobs.findUniqueOrThrow.mockResolvedValue({ ...row, kind: 'CLIP', consentId: 'k1', options: {} });
    db.socialAiConsent.findFirst.mockResolvedValue(null);
    await runAiMediaJob('job1');
    expect(currentProvider.makeClip).not.toHaveBeenCalled();
    expect(jobs.update.mock.calls[0][0].data).toMatchObject({ status: 'FAILED', costUsd: 0 });
  });
});

describe('consent recordings', () => {
  it('are told apart by their bytes', () => {
    const bytes = (text: string) => Uint8Array.from(text, (letter) => letter.charCodeAt(0));
    expect(detectRecording(bytes('\0\0\0\x20ftypisom'))?.extension).toBe('mp4');
    expect(detectRecording(bytes('\0\0\0\x20ftypM4A '))?.extension).toBe('m4a');
    expect(detectRecording(bytes('\x1a\x45\xdf\xa3aaaaaaaa'))?.extension).toBe('webm');
    expect(detectRecording(bytes('<!DOCTYPE html'))).toBeNull();
  });
});

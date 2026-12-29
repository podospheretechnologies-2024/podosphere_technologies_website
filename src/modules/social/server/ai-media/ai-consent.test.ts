import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/audit.service', () => ({ logAudit: vi.fn() }));
vi.mock('./ai-media.service', () => ({ privateFile: vi.fn(), toJobItem: (job: unknown) => job }));
vi.mock('../storage/storage.factory', () => {
  const storage = { save: vi.fn(), remove: vi.fn() };
  return { getStorage: () => storage };
});
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    $transaction: vi.fn((work: Promise<unknown>[]) => Promise.all(work)),
    socialCustomer: { findFirst: vi.fn() },
    socialAiConsent: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      deleteMany: vi.fn(),
    },
    socialAiMediaJob: { create: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
  },
}));

import { prisma } from '@/shared/lib/prisma';
import { wavFile } from '../../lib/ai-video/wav-file';
import { getStorage } from '../storage/storage.factory';
import { aiConsentService } from './ai-consent.service';
import { deleteClientVoices } from './delete-voice';

type Mock = ReturnType<typeof vi.fn>;
const db = prisma as unknown as Record<string, Record<string, Mock>>;
const consents = db.socialAiConsent;
const jobs = db.socialAiMediaJob;
const storage = getStorage() as unknown as { save: Mock; remove: Mock };
const client = { scope: { organizationId: 'org', customerIds: ['c1'] }, customerId: 'c1' } as never;
const voice = {
  id: 'v1',
  kind: 'VOICE',
  status: 'WAITING',
  recordingKey: null as string | null,
  createdAt: new Date(),
};
const webm = () =>
  new Blob([Uint8Array.of(0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0, 0, 0)]).stream();
const speech = async () =>
  Buffer.from(await wavFile(new Float32Array(48_000), 24_000).arrayBuffer());

beforeEach(() => {
  vi.clearAllMocks();
  db.socialCustomer.findFirst.mockResolvedValue({
    name: 'Podosphere',
    aiMediaMonthlyLimitUsd: { toNumber: () => 1 },
  });
  consents.findFirst.mockResolvedValue(voice);
  consents.create.mockResolvedValue({ id: 'v1' });
  consents.findUniqueOrThrow.mockResolvedValue({ recordingKey: 'r.webm' });
  consents.updateMany.mockResolvedValue({ count: 1 });
  jobs.create.mockImplementation(({ data }: { data: object }) =>
    Promise.resolve({ id: 'j1', ...data })
  );
  jobs.findMany.mockResolvedValue([]);
  storage.save.mockResolvedValue({ key: 'new.webm', url: '' });
});

describe('a copied voice', () => {
  it('starts with a sentence that has the client, the use and a new code in it', async () => {
    const { sentence } = await aiConsentService.startVoice(client, 'u', {
      personName: 'Ravi Kumar',
      purpose: 'Instagram reels',
      adult: true,
    });
    const code: string = consents.create.mock.calls[0][0].data.spokenCode;
    expect(code).toMatch(/^\d{4}$/);
    for (const part of ['Ravi Kumar', 'Podosphere', 'Instagram reels', [...code].join(' ')]) {
      expect(sentence).toContain(part);
    }
  });

  it('is off for a client without a monthly limit, except for taking a yes back', async () => {
    db.socialCustomer.findFirst.mockResolvedValue({
      name: 'Other brand',
      aiMediaMonthlyLimitUsd: { toNumber: () => 0 },
    });
    const recorded = { ...voice, recordingKey: 'r.webm' };
    consents.findFirst.mockResolvedValue(recorded);
    const details = { personName: 'Ravi Kumar', purpose: 'Instagram reels', adult: true } as const;
    await expect(aiConsentService.startVoice(client, 'u', details)).rejects.toThrow(/are off/);
    await expect(aiConsentService.recordVoice(client, 'v1', webm())).rejects.toThrow(/are off/);
    await expect(aiConsentService.change(client, 'u', 'v1', 'approve')).rejects.toThrow(/are off/);
    consents.findFirst.mockResolvedValue({ ...recorded, status: 'APPROVED' });
    await expect(
      aiConsentService.saveSpeech(client, 'u', 'v1', 'नमस्ते', await speech())
    ).rejects.toThrow(/are off/);
    expect(storage.save).not.toHaveBeenCalled();
    await aiConsentService.change(client, 'u', 'v1', 'withdraw');
    expect(consents.updateMany.mock.calls[0][0].data.status).toBe('WITHDRAWN');
  });

  it('takes one recording, soon after the code was shown', async () => {
    await aiConsentService.recordVoice(client, 'v1', webm());
    expect(consents.updateMany.mock.calls[0][0].data).toEqual({ recordingKey: 'new.webm' });
    const refused = [
      { ...voice, recordingKey: 'old.webm' },
      { ...voice, createdAt: new Date(Date.now() - 31 * 60_000) },
      { ...voice, status: 'WITHDRAWN' },
      { ...voice, kind: 'PHOTO' },
    ];
    for (const row of refused) {
      consents.findFirst.mockResolvedValue(row);
      await expect(aiConsentService.recordVoice(client, 'v1', webm())).rejects.toThrow(/new one/);
    }
    expect(storage.save).toHaveBeenCalledTimes(1);
  });

  it('keeps no file when two recordings arrive at once', async () => {
    consents.updateMany.mockResolvedValue({ count: 0 });
    await expect(aiConsentService.recordVoice(client, 'v1', webm())).rejects.toThrow(/new one/);
    expect(storage.remove).toHaveBeenCalledWith('new.webm');
  });

  it('cannot be approved before it is recorded', async () => {
    await expect(aiConsentService.change(client, 'u', 'v1', 'approve')).rejects.toThrow(
      /no recording/
    );
  });

  it('speaks only while its owner agrees, and stays tied to that consent', async () => {
    await expect(
      aiConsentService.saveSpeech(client, 'u', 'v1', 'नमस्ते', await speech())
    ).rejects.toThrow(/not approved/);
    consents.findFirst.mockResolvedValue({ ...voice, status: 'APPROVED', recordingKey: 'r.webm' });
    await expect(
      aiConsentService.saveSpeech(client, 'u', 'v1', 'नमस्ते', Buffer.alloc(100))
    ).rejects.toThrow(/WAV/);
    await aiConsentService.saveSpeech(client, 'u', 'v1', 'नमस्ते', await speech());
    expect(jobs.create.mock.calls[0][0].data).toMatchObject({
      consentId: 'v1',
      costUsd: 0,
      seconds: 2,
      status: 'READY',
    });
  });

  it('is deleted with everything it said when the owner takes the yes back', async () => {
    consents.findFirst.mockResolvedValue({ ...voice, status: 'APPROVED', recordingKey: 'r.webm' });
    jobs.findMany.mockResolvedValue([{ fileKey: 'said.wav' }]);
    await aiConsentService.change(client, 'u', 'v1', 'withdraw');
    expect(storage.remove.mock.calls.flat()).toEqual(['r.webm', 'said.wav']);
    expect(consents.update.mock.calls[0][0].data).toEqual({ recordingKey: null });
    expect(jobs.updateMany.mock.calls[0][0].data).toMatchObject({ fileKey: null });
  });

  it('is deleted again when the owner takes the yes back while it speaks', async () => {
    const approved = { ...voice, status: 'APPROVED', recordingKey: 'r.webm' };
    consents.findFirst.mockResolvedValueOnce(approved);
    consents.findFirst.mockResolvedValueOnce({ ...approved, status: 'WITHDRAWN' });
    jobs.findMany.mockResolvedValue([{ fileKey: 'new.wav' }]);
    await expect(
      aiConsentService.saveSpeech(client, 'u', 'v1', 'नमस्ते', await speech())
    ).rejects.toThrow(/consent back/);
    expect(storage.remove).toHaveBeenCalledWith('new.wav');
  });

  it('can be withdrawn again while its recording is still there', async () => {
    consents.findFirst.mockResolvedValue({ ...voice, status: 'WITHDRAWN', recordingKey: 'r.webm' });
    await aiConsentService.change(client, 'u', 'v1', 'withdraw');
    expect(consents.updateMany.mock.calls[0][0].where.status.in).toContain('WITHDRAWN');
    expect(storage.remove).toHaveBeenCalledWith('r.webm');
  });

  it('goes when its client is deleted', async () => {
    consents.findMany.mockResolvedValue([{ id: 'v1' }]);
    await deleteClientVoices('c1');
    expect(consents.updateMany.mock.calls[0][0].data).toEqual({ status: 'WITHDRAWN' });
    expect(storage.remove).toHaveBeenCalledWith('r.webm');
  });

  it('leaves the recording of a photo consent as proof', async () => {
    consents.findFirst.mockResolvedValue({ ...voice, kind: 'PHOTO', recordingKey: 'r.mp4' });
    await aiConsentService.change(client, 'u', 'v1', 'withdraw');
    expect(storage.remove).not.toHaveBeenCalled();
  });
});

import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import { getStorage } from '../storage/storage.factory';

/** After the status says WITHDRAWN, so nothing new can be added to it. Safe to run again. */
export async function deleteVoice(id: string): Promise<void> {
  const { recordingKey } = await prisma.socialAiConsent.findUniqueOrThrow({ where: { id } });
  const spoken = await prisma.socialAiMediaJob.findMany({
    where: { consentId: id, fileKey: { not: null } },
    select: { fileKey: true },
  });
  for (const key of [recordingKey, ...spoken.map((job) => job.fileKey)]) {
    if (key) await getStorage().remove(key);
  }
  await prisma.$transaction([
    prisma.socialAiConsent.update({ where: { id }, data: { recordingKey: null } }),
    prisma.socialAiMediaJob.updateMany({
      where: { consentId: id },
      data: { fileKey: null, deletedAt: new Date() },
    }),
  ]);
}

/** For a client that is deleted: nobody can open its page any more to take a voice back. */
export async function deleteClientVoices(customerId: string): Promise<void> {
  const mine = { customerId, kind: 'VOICE', recordingKey: { not: null } } as const;
  await prisma.socialAiConsent.updateMany({ where: mine, data: { status: 'WITHDRAWN' } });
  const voices = await prisma.socialAiConsent.findMany({ where: mine, select: { id: true } });
  for (const { id } of voices) await deleteVoice(id);
}

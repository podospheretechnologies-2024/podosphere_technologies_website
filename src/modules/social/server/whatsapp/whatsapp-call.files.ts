import 'server-only';
import type { Prisma } from '@/generated/prisma/client';
import { Prisma as PrismaNamespace } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { getStorage } from '../storage/storage.factory';

/**
 * Removes what was kept of one call: the recording and the transcript, and the summary too when
 * someone asked for it. What is still on its way from Meta is not fetched any more.
 */
export async function dropCallFiles(
  id: string,
  { summaryToo }: { summaryToo: boolean }
): Promise<void> {
  const call = await prisma.whatsAppCall.findUnique({
    where: { id },
    select: { recordingKey: true, recordingAsked: true, transcriptAsked: true, summaryState: true },
  });
  if (!call) return;
  // First the file: with the row changed first, a failure here would leave a file nobody knows of.
  if (call.recordingKey) await getStorage().removePrivate(call.recordingKey);
  const data: Prisma.WhatsAppCallUncheckedUpdateInput = {
    recordingKey: null,
    recordingBytes: null,
    transcript: null,
    nextFetchAt: null,
    ...(call.recordingAsked ? { recordingState: 'deleted' } : {}),
    ...(call.transcriptAsked ? { transcriptState: 'deleted' } : {}),
    ...(summaryToo ? { summary: PrismaNamespace.DbNull } : {}),
    ...(summaryToo || call.summaryState === 'pending' ? { summaryState: 'deleted' } : {}),
  };
  await prisma.whatsAppCall.update({ where: { id }, data });
}

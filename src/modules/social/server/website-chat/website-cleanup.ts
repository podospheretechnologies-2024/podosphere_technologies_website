import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import { WEBSITE_CHAT_KEEP_DAYS, WEBSITE_PLATFORM } from '../../config/website-chat';

const BATCH = 500;

/** Deletes website chats for good once they were quiet for the time the visitor was told. */
export async function deleteOldWebsiteChats(now = new Date()): Promise<{ deleted: number }> {
  const before = new Date(now.getTime() - WEBSITE_CHAT_KEEP_DAYS * 24 * 60 * 60 * 1000);
  const old = { platform: WEBSITE_PLATFORM, lastMessageAt: { lt: before } };
  let deleted = 0;
  for (let found = BATCH; found === BATCH;) {
    const rows = await prisma.socialInboxThread.findMany({
      where: old,
      select: { id: true },
      take: BATCH,
    });
    found = rows.length;
    if (found === 0) break;
    const { count } = await prisma.socialInboxThread.deleteMany({
      where: { id: { in: rows.map(({ id }) => id) }, ...old },
    });
    deleted += count;
  }
  if (deleted > 0) console.log(`[website-chat] deleted ${deleted} old chat(s)`);
  return { deleted };
}

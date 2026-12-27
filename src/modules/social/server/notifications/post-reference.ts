import 'server-only';
import { resolveTimeZone } from '@/shared/lib/metric-window';
import { prisma } from '@/shared/lib/prisma';
import { dayIn, formatDayTime } from '../../lib/portal-calendar';

const CALENDAR_LINK = '/dashboard/social/calendar';
const LABEL_LENGTH = 60;

export interface PostReference {
  /** `"Republic Day sale" (Tue 26 Jan, 6:00 pm)`, the time in the workspace's time zone. */
  label: string;
  /** Name of the client the post is for. */
  client: string | null;
  /** The calendar on the day of the post. */
  link: string;
}

function firstWords(content: string): string | null {
  const text = content
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length <= LABEL_LENGTH) return text || null;
  return `${text
    .slice(0, LABEL_LENGTH + 1)
    .replace(/\s+\S*$/, '')
    .slice(0, LABEL_LENGTH)}…`;
}

/** "Client: text", or the text alone when the client is not known. */
export function aboutClient(client: string | null | undefined, text: string): string {
  return client ? `${client}: ${text}` : text.charAt(0).toUpperCase() + text.slice(1);
}

/** How an alert names a post. It never fails: the alert matters more than its wording. */
export async function describePost(
  organizationId: string,
  customerId: string | null,
  group: string
): Promise<PostReference> {
  try {
    const post = await prisma.socialPost.findFirst({
      where: { organizationId, customerId, group, parentPostId: null, deletedAt: null },
      select: {
        content: true,
        publishDate: true,
        customer: { select: { name: true } },
        organization: { select: { timeZone: true } },
      },
    });
    if (post) {
      const timeZone = resolveTimeZone(post.organization.timeZone);
      const words = firstWords(post.content);
      return {
        label: `${words ? `"${words}"` : 'a post without text'} (${formatDayTime(timeZone, post.publishDate)})`,
        client: post.customer?.name ?? null,
        link: `${CALENDAR_LINK}?day=${dayIn(timeZone, post.publishDate)}`,
      };
    }
  } catch (error) {
    console.error(`[notifications] could not look up post group ${group}`, error);
  }
  return { label: 'a post', client: null, link: CALENDAR_LINK };
}

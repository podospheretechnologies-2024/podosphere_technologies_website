import type { Metadata } from 'next';
import { SocialCalendar } from '@/modules/social/components/calendar/social-calendar';

export const metadata: Metadata = {
  title: 'Calendar',
};

/** `?day=2027-01-04` opens that day instead of this week, `?documents=open` the client's PDFs. */
export default async function CalendarPage(props: {
  searchParams: Promise<{ day?: string | string[]; documents?: string | string[] }>;
}) {
  const { day, documents } = await props.searchParams;
  const isDay = typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) && Date.parse(day) > 0;
  return (
    <SocialCalendar initialDay={isDay ? day : undefined} openDocuments={documents === 'open'} />
  );
}

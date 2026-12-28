import type { Metadata } from 'next';
import { SocialCalendar } from '@/modules/social/components/calendar/social-calendar';

export const metadata: Metadata = {
  title: 'Calendar',
};

/** `?day=2027-01-04` opens that day instead of this week. The calendar reads the other links itself. */
export default async function CalendarPage(props: {
  searchParams: Promise<{ day?: string | string[] }>;
}) {
  const { day } = await props.searchParams;
  const isDay = typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) && Date.parse(day) > 0;
  const initialDay = isDay ? day : undefined;
  // The key opens the day also when the calendar is already on screen.
  return <SocialCalendar key={initialDay} initialDay={initialDay} />;
}

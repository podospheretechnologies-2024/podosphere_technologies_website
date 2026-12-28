import type { Metadata } from 'next';
import { SocialCalendar } from '@/modules/social/components/calendar/social-calendar';

export const metadata: Metadata = {
  title: 'Calendar',
};

/** The calendar reads its links itself, e.g. `?day=2027-01-04` (hooks/use-calendar-address). */
export default function CalendarPage() {
  return <SocialCalendar />;
}

'use client';

import dayjs, { type Dayjs } from 'dayjs';
import { useSearchParams } from 'next/navigation';
import { useSyncExternalStore } from 'react';
import type { CalendarView } from '../config/calendar';
import { dayKey, readCalendarAddress } from '../lib/calendar';
import { replaceQueryParam } from '../lib/query-param.client';

const PHONE = '(max-width: 767px)';

function onPhoneChange(notify: () => void) {
  const query = window.matchMedia(PHONE);
  query.addEventListener('change', notify);
  return () => query.removeEventListener('change', notify);
}

/** What the calendar shows, kept in the address (?view=, ?day=, ?tag=), so a reload or link keeps it. */
export function useCalendarAddress() {
  const phone = useSyncExternalStore(
    onPhoneChange,
    () => window.matchMedia(PHONE).matches,
    () => false
  );
  const { view, day, tagId } = readCalendarAddress(useSearchParams(), phone);

  return {
    view,
    cursor: dayjs(day),
    tagId,
    show(next: { view?: CalendarView; day?: Dayjs }) {
      replaceQueryParam('view', next.view ?? view);
      if (!next.day) return;
      const key = dayKey(next.day);
      // Today stays out of the address, so a saved link opens the day it is opened on.
      replaceQueryParam('day', key === dayKey(dayjs()) ? null : key);
    },
    setTagId: (id: string | null) => replaceQueryParam('tag', id),
  };
}

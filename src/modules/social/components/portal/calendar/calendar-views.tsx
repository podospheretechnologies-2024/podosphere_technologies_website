import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { cn } from '@/shared/lib/cn';
import { formatDay, monthOf, WEEK_HEADER } from '../../../lib/portal-calendar';
import type { PortalPostItem } from '../../../types/portal-content';
import { PostChip } from './post-chip';

const MAX_CHIPS = 3;

interface ViewProps {
  /** Posts per day (YYYY-MM-DD). */
  days: Map<string, PortalPostItem[]>;
  today: string;
  timeZone: string;
  onOpen: (item: PortalPostItem) => void;
}

function DayNumber({ day, today }: { day: string; today: string }) {
  const isToday = day === today;
  return (
    <time
      dateTime={day}
      aria-current={isToday ? 'date' : undefined}
      className={cn(
        'mb-1 inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-xs font-semibold tabular-nums',
        isToday ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'
      )}
    >
      {Number(day.slice(8))}
      <span className="sr-only">{isToday ? ' today' : ''}</span>
    </time>
  );
}

function WeekHeader({ week, today }: { week?: string[]; today?: string }) {
  return (
    <thead>
      <tr>
        {WEEK_HEADER.map((name, index) => (
          <th
            key={name}
            scope="col"
            className={cn(
              'border-border border-b px-1 py-2 text-center text-xs font-semibold',
              week && week[index] === today ? 'text-foreground' : 'text-muted-foreground'
            )}
          >
            {name}
          </th>
        ))}
      </tr>
    </thead>
  );
}

export function MonthGrid({
  weeks,
  month,
  label,
  days,
  today,
  timeZone,
  onOpen,
  onShowWeek,
}: ViewProps & {
  weeks: string[][];
  month: string;
  label: string;
  onShowWeek: (day: string) => void;
}) {
  return (
    <div className="border-border overflow-hidden rounded-xl border">
      <table className="w-full table-fixed border-collapse">
        <caption className="sr-only">Posts in {label}</caption>
        <WeekHeader />
        <tbody>
          {weeks.map((week) => (
            <tr key={week[0]}>
              {week.map((day) => {
                const posts = days.get(day) ?? [];
                const more = posts.length - MAX_CHIPS;
                return (
                  <td
                    key={day}
                    className={cn(
                      'border-border h-28 border-r border-b p-1 align-top last:border-r-0',
                      monthOf(day) !== month && 'bg-surface-muted/40'
                    )}
                  >
                    <DayNumber day={day} today={today} />
                    <div className="space-y-1">
                      {posts.slice(0, MAX_CHIPS).map((item) => (
                        <PostChip key={item.id} item={item} timeZone={timeZone} onOpen={onOpen} />
                      ))}
                      {more > 0 && (
                        <button
                          type="button"
                          onClick={() => onShowWeek(day)}
                          aria-label={`${more} more on ${formatDay(day)}. Show the week`}
                          className="text-muted-foreground hover:text-foreground min-h-6 w-full rounded px-1 text-left text-xs font-medium underline underline-offset-2"
                        >
                          {more} more
                        </button>
                      )}
                    </div>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function WeekGrid({
  week,
  label,
  days,
  today,
  timeZone,
  onOpen,
}: ViewProps & { week: string[]; label: string }) {
  return (
    <div className="border-border overflow-hidden rounded-xl border">
      <table className="w-full table-fixed border-collapse">
        <caption className="sr-only">Posts from {label}</caption>
        <WeekHeader week={week} today={today} />
        <tbody>
          <tr>
            {week.map((day) => (
              <td key={day} className="border-border h-72 border-r p-1.5 align-top last:border-r-0">
                <DayNumber day={day} today={today} />
                <div className="space-y-1.5">
                  {(days.get(day) ?? []).map((item) => (
                    <PostChip key={item.id} item={item} timeZone={timeZone} onOpen={onOpen} />
                  ))}
                </div>
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  );
}

/**
 * Phones: only the days that have a post. While today is among them the list starts there, with the
 * earlier days behind a button. A month that is over is shown whole.
 */
export function DayList({ shown, days, today, timeZone, onOpen }: ViewProps & { shown: string[] }) {
  const [showsEarlier, setShowsEarlier] = useState(false);
  const filled = shown.filter((day) => days.has(day));
  const coming = shown.includes(today) ? filled.filter((day) => day >= today) : filled;
  const visible = showsEarlier ? filled : coming;
  if (filled.length === 0) {
    return (
      <p className="border-border text-muted-foreground rounded-xl border border-dashed px-4 py-10 text-center text-sm">
        No posts here yet.
      </p>
    );
  }
  return (
    <>
      {visible.length < filled.length && (
        <Button variant="secondary" className="mb-4 w-full" onClick={() => setShowsEarlier(true)}>
          Show earlier days
        </Button>
      )}
      {visible.length === 0 && (
        <p className="text-muted-foreground px-4 py-6 text-center text-sm">
          Nothing more is planned here yet.
        </p>
      )}
      <ol className="space-y-5">
        {visible.map((day) => (
          <li key={day} id={`day-${day}`} className="scroll-mt-20">
            <h4 className="mb-2 text-sm font-semibold">
              <time dateTime={day}>{formatDay(day)}</time>
              {day === today && <span className="text-muted-foreground font-medium"> · Today</span>}
            </h4>
            <div className="space-y-2">
              {days.get(day)!.map((item) => (
                <PostChip key={item.id} item={item} timeZone={timeZone} roomy onOpen={onOpen} />
              ))}
            </div>
          </li>
        ))}
      </ol>
    </>
  );
}

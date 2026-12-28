'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import useSWR from 'swr';
import { Button } from '@/shared/components/ui/button';
import { Modal } from '@/shared/components/ui/modal';
import { SegmentedControl } from '@/shared/components/ui/segmented-control';
import { fetcher } from '@/shared/lib/fetcher';
import {
  addDays,
  formatDayTime,
  formatMonth,
  formatWeek,
  groupByDay,
  monthOf,
  monthWeeks,
  shiftMonth,
  timeZoneLabel,
  weekDays,
} from '../../../lib/portal-calendar';
import { portalContentRoute } from '../../../lib/portal-content.client';
import type { PortalContentDto, PortalPostItem } from '../../../types/portal-content';
import { ApproveAll } from './approve-all';
import { DayList, MonthGrid, WeekGrid } from './calendar-views';
import { NeedsYouStrip } from './needs-you-strip';
import { PostSheet } from './post-sheet';

const VIEWS = [
  { value: 'month', label: 'Month' },
  { value: 'week', label: 'Week' },
] as const;

type View = (typeof VIEWS)[number]['value'];
type Dialog =
  | { kind: 'post'; item: PortalPostItem; notice?: string }
  | { kind: 'all'; items: PortalPostItem[] };

/** The client's own calendar. Months and weeks on wide screens, a list of days on phones. */
export function PortalCalendar({
  initial,
  waitingDocuments = 0,
  canAct,
  showWaiting = false,
}: {
  initial: PortalContentDto;
  /** Documents that wait for the client's answer. The page lists them above the calendar. */
  waitingDocuments?: number;
  canAct: boolean;
  /** Start with every waiting post listed, not only the first ones. */
  showWaiting?: boolean;
}) {
  const [view, setView] = useState<View>('month');
  const [cursor, setCursor] = useState(
    monthOf(initial.today) === initial.month ? initial.today : `${initial.month}-01`
  );
  const [dialog, setDialog] = useState<Dialog | null>(null);
  // Closing keeps the dialog in the page, so the browser puts the focus back where it was.
  const [open, setOpen] = useState(false);

  const month = monthOf(cursor);
  const {
    data = initial,
    error,
    mutate,
  } = useSWR<PortalContentDto>(portalContentRoute(month), fetcher, {
    fallbackData: month === initial.month ? initial : undefined,
    keepPreviousData: true,
  });
  const { timeZone, today, now } = data;
  const loading = data.month !== month && !error;

  const week = weekDays(cursor);
  const weeks = monthWeeks(month);
  const label = view === 'month' ? formatMonth(month) : formatWeek(week);
  const shownDays = view === 'month' ? weeks.flat().filter((day) => monthOf(day) === month) : week;
  const days = groupByDay(timeZone, data.month === month ? data.items : []);
  const viewProps = { days, today, timeZone, onOpen: openPost };

  function show(next: Dialog) {
    setDialog(next);
    setOpen(true);
  }

  function openPost(item: PortalPostItem) {
    show({ kind: 'post', item });
  }

  function move(direction: 1 | -1) {
    setCursor(view === 'month' ? shiftMonth(month, direction) : addDays(cursor, 7 * direction));
  }

  function goToToday() {
    setCursor(today);
    // On phones the earlier days may be open above today.
    requestAnimationFrame(() => {
      const day = shownDays.find((entry) => entry >= today && days.has(entry));
      document.getElementById(`day-${day}`)?.scrollIntoView({ block: 'start' });
    });
  }

  const refresh = () => void mutate();

  /** The agency sent a new version while this one was open: show it, and say why. */
  async function showNewVersion(old: PortalPostItem, notice: string) {
    const fresh = await mutate().catch(() => undefined);
    const item = fresh?.needsYou.find((entry) => entry.group === old.group);
    if (!item) return;
    setDialog((current) =>
      current?.kind === 'post' && current.item === old ? { kind: 'post', item, notice } : current
    );
  }

  return (
    <div className="space-y-6">
      <NeedsYouStrip
        items={data.needsYou}
        documents={waitingDocuments}
        now={now}
        timeZone={timeZone}
        canAct={canAct}
        startWithAll={showWaiting}
        onOpen={openPost}
        onApproveAll={(items) => show({ kind: 'all', items })}
      />

      <section aria-labelledby="calendar-title" aria-busy={loading} className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 id="calendar-title" aria-live="polite" className="text-lg font-semibold">
              {label}
            </h3>
            <p className="text-muted-foreground text-xs">
              Times are in {timeZoneLabel(timeZone)}
              {loading ? ' · Loading…' : ''}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 max-md:w-full">
            <div className="max-md:hidden">
              <SegmentedControl label="View" options={VIEWS} value={view} onChange={setView} />
            </div>
            <Button
              variant="secondary"
              onClick={() => move(-1)}
              aria-label={`Previous ${view}`}
              className="max-md:flex-1"
            >
              <ChevronLeft aria-hidden className="size-4" />
            </Button>
            <Button variant="secondary" onClick={goToToday} className="max-md:flex-1">
              Today
            </Button>
            <Button
              variant="secondary"
              onClick={() => move(1)}
              aria-label={`Next ${view}`}
              className="max-md:flex-1"
            >
              <ChevronRight aria-hidden className="size-4" />
            </Button>
          </div>
        </div>

        {error && (
          <p role="alert" className="text-danger text-sm">
            We could not load this month.{' '}
            <button type="button" onClick={refresh} className="underline underline-offset-2">
              Try again
            </button>
          </p>
        )}

        <div className="max-md:hidden">
          {view === 'month' ? (
            <MonthGrid
              {...viewProps}
              weeks={weeks}
              month={month}
              label={label}
              onShowWeek={(day) => {
                setCursor(day);
                setView('week');
              }}
            />
          ) : (
            <WeekGrid {...viewProps} week={week} label={label} />
          )}
        </div>
        <div className="md:hidden">
          {/* The key hides the earlier days again when the client comes back to this month. */}
          <DayList key={label} {...viewProps} shown={shownDays} />
        </div>
      </section>

      <Modal
        open={open}
        size="lg"
        title={
          dialog?.kind === 'all'
            ? 'Approve these posts?'
            : dialog
              ? formatDayTime(timeZone, dialog.item.date)
              : ''
        }
        description={
          dialog?.kind === 'all'
            ? 'Each one goes out at its own time, on every channel it was made for.'
            : undefined
        }
        onClose={() => setOpen(false)}
      >
        {open && dialog?.kind === 'post' && (
          <PostSheet
            key={`${dialog.item.id}:${dialog.item.version}`}
            item={dialog.item}
            notice={dialog.notice}
            now={now}
            timeZone={timeZone}
            canAct={canAct}
            onChanged={refresh}
            onStale={(notice) => void showNewVersion(dialog.item, notice)}
          />
        )}
        {open && dialog?.kind === 'all' && (
          <ApproveAll
            items={dialog.items}
            now={now}
            timeZone={timeZone}
            onChanged={refresh}
            onClose={() => setOpen(false)}
          />
        )}
      </Modal>
    </div>
  );
}

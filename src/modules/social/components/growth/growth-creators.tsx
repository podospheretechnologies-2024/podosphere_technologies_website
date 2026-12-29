'use client';

import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { cn } from '@/shared/lib/cn';
import { ADD_UP_NOTE, CREATOR_STAGES, type CreatorStage } from '../../config/creators';
import type { CreatorCollab, CreatorsPanel } from '../../types/creators';
import { AddCreator } from './growth-creators-add';
import { CreatorDrawer } from './growth-creators-drawer';
import { StageSection, WaitingCard } from './growth-creators-list';
import { dayText, Notice, useAction, type DrawerTab } from './creators-shared';
import { growthCall, useGrowth } from './growth-api';
import { Empty, ErrorLine, Panel } from './growth-ui';

/** What the person has to know about the order numbers before reading them. */
function OrdersNotice({ data }: { data: CreatorsPanel }) {
  if (!data.store.connected) {
    return (
      <Notice>
        No Shopify store is connected, so orders cannot be counted. Everything else works. Connect
        the store in Setup to see what each creator brings.
      </Notice>
    );
  }
  if (!data.ordersReadAt) {
    return (
      <Notice>
        The orders of this store have not been read yet. Press Refresh orders, or look again
        tomorrow morning.
      </Notice>
    );
  }
  if (data.ordersUnreadSince) {
    return (
      <Notice>
        Orders from {dayText(data.ordersUnreadSince)} on still have to be read again, so the numbers
        may not be complete. Press Refresh orders, or it goes on tomorrow morning.
      </Notice>
    );
  }
  return null;
}

/** The drawer may have been opened from far down the list. */
const showOnce = (element: HTMLElement | null) => element?.scrollIntoView({ block: 'center' });

export function KeptFiles({ names, onHide }: { names: string[]; onHide: () => void }) {
  if (names.length === 0) return null;
  return (
    <div
      role="status"
      ref={showOnce}
      className="bg-warning/10 flex flex-wrap items-center gap-2 rounded-lg px-3 py-2 text-sm"
    >
      <span className="min-w-0 break-words">
        Deleted. {names.length === 1 ? 'This file was' : 'These files were'} kept in the media
        library, because a draft, a planned post or other work with a creator still uses{' '}
        {names.length === 1 ? 'it' : 'them'}: <b>{names.join(', ')}</b>
      </span>
      <Button size="sm" variant="ghost" className="h-7" onClick={onHide}>
        OK
      </Button>
    </div>
  );
}

function StageFilter({
  collabs,
  value,
  onChange,
}: {
  collabs: CreatorCollab[];
  value: CreatorStage | null;
  onChange: (stage: CreatorStage | null) => void;
}) {
  const options = [
    { id: null, label: 'All', n: collabs.length },
    ...CREATOR_STAGES.map(({ id, label }) => ({
      id,
      label,
      n: collabs.filter((row) => row.stage === id).length,
    })),
  ].filter(({ id, n }) => n > 0 || id === value);
  return (
    <div
      role="group"
      aria-label="Show one stage"
      className="-mx-4 flex gap-1 overflow-x-auto px-4 pb-1 lg:hidden"
    >
      {options.map(({ id, label, n }) => (
        <button
          key={label}
          type="button"
          aria-pressed={value === id}
          onClick={() => onChange(id)}
          className={cn(
            'border-border h-9 rounded-full border px-3 text-sm whitespace-nowrap',
            value === id ? 'bg-foreground text-background' : 'bg-surface'
          )}
        >
          {label} {n}
        </button>
      ))}
    </div>
  );
}

export function CreatorsTab() {
  const { data, error, isLoading, mutate } = useGrowth<CreatorsPanel>('/creators', {
    keepPreviousData: true,
  });
  const [stage, setStage] = useState<CreatorStage | null>(null);
  const [isAdding, setIsAdding] = useState(false);
  const [open, setOpen] = useState<{ id: string; tab: DrawerTab } | null>(null);
  /** After a deletion: files that stayed because something still uses them. */
  const [keptFiles, setKeptFiles] = useState<string[]>([]);
  const action = useAction(() => mutate());

  if (!data) {
    return (
      <Panel title="Creators">
        <ErrorLine error={error?.message ?? null} />
        {isLoading && <Empty>Loading…</Empty>}
      </Panel>
    );
  }

  const { collabs, canEdit, store } = data;
  const openCollab = collabs.find((row) => row.id === open?.id);
  const show = (id: string, tab: DrawerTab = 'details') => setOpen({ id, tab });
  const move = (id: string, next: CreatorStage) =>
    void action.run(() =>
      growthCall(`/creators/collabs/${id}`, 'PATCH', {
        stage: next,
        updatedAt: collabs.find((row) => row.id === id)!.updatedAt,
      })
    );

  return (
    <div className="flex flex-col gap-4">
      <KeptFiles names={keptFiles} onHide={() => setKeptFiles([])} />
      {collabs.length > 0 && <WaitingCard collabs={collabs} onOpen={show} />}

      <Panel
        title="Creators"
        action={
          canEdit && (
            <div className="flex flex-wrap gap-2">
              {store.connected && collabs.length > 0 && (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={action.isBusy}
                  onClick={() => void action.run(() => growthCall('/post-sales/refresh', 'POST'))}
                >
                  {action.isBusy ? 'Working…' : 'Refresh orders'}
                </Button>
              )}
              <Button size="sm" onClick={() => setIsAdding(true)}>
                Add creator
              </Button>
            </div>
          )
        }
      >
        <p className="text-muted-foreground text-xs">
          Who makes content for {data.clientName}, what was agreed and what it brought.{' '}
          {collabs.length > 0 && store.connected && ADD_UP_NOTE}
        </p>
        <ErrorLine error={action.error ?? error?.message ?? null} />
        {(collabs.length > 0 || !store.connected) && <OrdersNotice data={data} />}

        {collabs.length === 0 ? (
          <Empty>
            No creators yet.{' '}
            {canEdit
              ? 'Add the first one to keep the agreement, the dates and the coupon code in one place.'
              : 'Somebody who may draft can add the first one.'}
          </Empty>
        ) : (
          <>
            <StageFilter collabs={collabs} value={stage} onChange={setStage} />
            {CREATOR_STAGES.map(({ id }) => (
              <StageSection
                key={id}
                stage={id}
                collabs={collabs.filter((row) => row.stage === id)}
                isHiddenOnPhone={stage !== null && stage !== id}
                isPicked={stage === id}
                canEdit={canEdit}
                isBusy={action.isBusy}
                onOpen={show}
                onMove={move}
              />
            ))}
          </>
        )}
      </Panel>

      {isAdding && (
        <AddCreator
          onClose={() => setIsAdding(false)}
          onAdded={async (id) => {
            await mutate();
            setIsAdding(false);
            show(id);
          }}
        />
      )}
      {open && openCollab && (
        <CreatorDrawer
          key={open.id}
          collab={openCollab}
          panel={data}
          initialTab={open.tab}
          onChanged={() => mutate()}
          onClose={(kept) => {
            setOpen(null);
            if (kept) setKeptFiles(kept);
          }}
        />
      )}
    </div>
  );
}

'use client';

import { useEffect, useRef, useState } from 'react';
import { Modal } from '@/shared/components/ui/modal';
import { cn } from '@/shared/lib/cn';
import { stageLabel } from '../../config/creators';
import type { CreatorCollab, CreatorsPanel } from '../../types/creators';
import type { DrawerTab } from './creators-shared';
import { DeliverablesSection } from './growth-creators-deliverables';
import {
  AgreementSection,
  CodeSection,
  DetailsSection,
  SalesSection,
} from './growth-creators-sections';
import { MessagesSection } from './growth-creators-messages';

const TABS: { id: DrawerTab; label: string }[] = [
  { id: 'details', label: 'Details' },
  { id: 'agreement', label: 'Agreement' },
  { id: 'deliverables', label: 'Deliverables' },
  { id: 'code', label: 'Code and link' },
  { id: 'sales', label: 'Sales' },
  { id: 'messages', label: 'Messages' },
];

/** Where an arrow key leads from this tab, round and round; null for any other key. */
export function tabAfter(key: string, current: DrawerTab): DrawerTab | null {
  const index = TABS.findIndex(({ id }) => id === current);
  const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: TABS.length - 1 }[key];
  return next === undefined ? null : TABS[(next + TABS.length) % TABS.length]!.id;
}

export interface SectionProps {
  collab: CreatorCollab;
  panel: CreatorsPanel;
  onChanged: () => Promise<unknown>;
  /** Tells the drawer that this form (`key`) holds something that is not saved. */
  onUnsaved: (key: string, isUnsaved: boolean) => void;
}

const LEAVE = 'Close without saving? What you typed is lost.';

/**
 * One collaboration. Every section stays on the page, so text typed in one is still there after a
 * look at another, and closing asks first while something is not saved.
 */
export function CreatorDrawer({
  collab,
  panel,
  initialTab,
  onChanged,
  onClose,
}: {
  collab: CreatorCollab;
  panel: CreatorsPanel;
  initialTab: DrawerTab;
  onChanged: () => Promise<unknown>;
  /** `keptFiles`: names of files that had to stay when the creator was deleted. */
  onClose: (keptFiles?: string[]) => void;
}) {
  const [tab, setTab] = useState(initialTab);
  const activeTab = useRef<HTMLButtonElement>(null);
  /** "deliverables:<id>" and the like. */
  const [unsaved, setUnsaved] = useState<readonly string[]>([]);
  const hasUnsaved = unsaved.length > 0;
  const onUnsaved = (key: string, isUnsaved: boolean) =>
    setUnsaved((now) => {
      if (now.includes(key) === isUnsaved) return now;
      return isUnsaved ? [...now, key] : now.filter((other) => other !== key);
    });

  // Reloading or leaving the page would lose the text as well.
  useEffect(() => {
    if (!hasUnsaved) return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [hasUnsaved]);

  // On a phone the row of tabs is wider than the screen.
  useEffect(() => {
    activeTab.current?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [tab]);

  const section = { collab, panel, onChanged, onUnsaved };
  const content: Record<DrawerTab, React.ReactNode> = {
    details: <DetailsSection {...section} onRemoved={onClose} />,
    agreement: <AgreementSection {...section} />,
    deliverables: <DeliverablesSection {...section} />,
    code: <CodeSection {...section} />,
    sales: <SalesSection {...section} />,
    messages: <MessagesSection {...section} />,
  };

  return (
    <Modal
      open
      size="lg"
      placement="right"
      title={collab.creator.name}
      description={`${collab.title} · ${stageLabel(collab.stage)}`}
      onClose={() => onClose()}
      mayClose={() => !hasUnsaved || window.confirm(LEAVE)}
    >
      <div
        role="tablist"
        aria-label="Sections"
        className="border-border -mx-4 mb-4 flex gap-1 overflow-x-auto border-b px-4 sm:-mx-6 sm:px-6"
      >
        {TABS.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`creator-tab-${id}`}
            aria-selected={tab === id}
            aria-controls={`creator-panel-${id}`}
            ref={tab === id ? activeTab : undefined}
            // One stop for the Tab key; the arrow keys go from one tab to the next.
            tabIndex={tab === id ? 0 : -1}
            onClick={() => setTab(id)}
            onKeyDown={(e) => {
              const next = tabAfter(e.key, id);
              if (!next) return;
              e.preventDefault();
              setTab(next);
              document.getElementById(`creator-tab-${next}`)?.focus();
            }}
            className={cn(
              '-mb-px h-10 border-b-2 px-2 text-sm whitespace-nowrap',
              tab === id
                ? 'border-primary text-primary font-semibold'
                : 'text-muted-foreground hover:text-foreground border-transparent'
            )}
          >
            {label}
            {unsaved.some((key) => key.startsWith(id)) && (
              <span className="text-warning" title="Not saved yet">
                {' '}
                •<span className="sr-only"> not saved yet</span>
              </span>
            )}
          </button>
        ))}
      </div>
      {TABS.map(({ id }) => (
        <div
          key={id}
          role="tabpanel"
          id={`creator-panel-${id}`}
          aria-labelledby={`creator-tab-${id}`}
          hidden={tab !== id}
        >
          {content[id]}
        </div>
      ))}
    </Modal>
  );
}

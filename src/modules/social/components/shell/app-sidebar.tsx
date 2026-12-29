'use client';

import { ChevronDown, PanelLeftClose, PanelLeftOpen, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { cn } from '@/shared/lib/cn';
import {
  findActiveNavItem,
  socialAppHome,
  visibleNavGroups,
  type SocialNavGroup,
  type SocialNavItem,
} from '../../config/app-nav';
import { useCanViewAds } from '../../hooks/use-client-rights';
import { useGuidePointer } from '../../hooks/use-guide';
import { useChatUnread } from '../../hooks/use-team-chat';
import { RailBadge } from './icon-rail';
import { SectionBackendPanel } from './section-backend-panel';
import { useWorkspaceRole } from './workspace-role-context';

const STORAGE_KEY = 'podosphere-social-nav';

interface NavState {
  collapsed: boolean;
  closedGroups: string[];
}

const DEFAULT_STATE: NavState = { collapsed: false, closedGroups: ['setup'] };

function readState(): NavState {
  try {
    const raw: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? 'null');
    if (!raw || typeof raw !== 'object') return DEFAULT_STATE;
    const { collapsed, closedGroups } = raw as Partial<Record<keyof NavState, unknown>>;
    return {
      collapsed: collapsed === true,
      closedGroups: Array.isArray(closedGroups)
        ? closedGroups.filter((key): key is string => typeof key === 'string')
        : DEFAULT_STATE.closedGroups,
    };
  } catch {
    return DEFAULT_STATE;
  }
}

function writeState(state: NavState) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Storage can be blocked; the menu then starts in its default state next time.
  }
}

interface AppSidebarProps {
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

/**
 * Left menu of the agency app: grouped, foldable, and collapsible to icons. Below `lg` it is a
 * drawer opened from the header. The client portal keeps its own `IconRail`.
 */
export function AppSidebar({ mobileOpen, onCloseMobile }: AppSidebarProps) {
  const { role } = useWorkspaceRole();
  const active = findActiveNavItem(usePathname(), useSearchParams());
  const chatUnread = useChatUnread();
  const [state, setState] = useState<NavState>(DEFAULT_STATE);
  const groups = visibleNavGroups(role, useCanViewAds());
  const activeKey = active?.key;
  const activeGroupKey = groups.find((group) =>
    group.items.some((item) => item.key === activeKey)
  )?.key;

  useEffect(() => setState(readState()), []);

  // Opening a page unfolds its group, so the current page is never hidden.
  useEffect(() => {
    if (!activeGroupKey) return;
    setState((current) =>
      current.closedGroups.includes(activeGroupKey)
        ? { ...current, closedGroups: current.closedGroups.filter((key) => key !== activeGroupKey) }
        : current
    );
  }, [activeGroupKey]);

  function change(next: NavState) {
    setState(next);
    writeState(next);
  }

  function toggleGroup(key: string) {
    const closed = state.closedGroups.includes(key);
    change({
      ...state,
      closedGroups: closed
        ? state.closedGroups.filter((entry) => entry !== key)
        : [...state.closedGroups, key],
    });
  }

  const shared = {
    groups,
    active,
    closedGroups: state.closedGroups,
    onToggleGroup: toggleGroup,
    badges: { 'client-chat': chatUnread },
    showDeveloperData: role !== 'MEMBER',
  };

  return (
    <>
      <aside
        className={cn(
          'bg-surface sticky top-3 z-45 hidden h-[calc(100vh-1.5rem)] shrink-0 flex-col self-start rounded-xl lg:flex',
          state.collapsed ? 'w-16' : 'w-60'
        )}
      >
        <SidebarContent
          {...shared}
          idPrefix="nav"
          collapsed={state.collapsed}
          onToggleCollapsed={() => change({ ...state, collapsed: !state.collapsed })}
        />
      </aside>
      {mobileOpen && (
        <MobileDrawer onClose={onCloseMobile}>
          <SidebarContent
            {...shared}
            idPrefix="nav-mobile"
            collapsed={false}
            onNavigate={onCloseMobile}
            onClose={onCloseMobile}
          />
        </MobileDrawer>
      )}
    </>
  );
}

function MobileDrawer({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    panelRef.current?.focus();
  }, []);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      onClose();
      return;
    }
    if (event.key !== 'Tab' || !panelRef.current) return;
    // Keep the focus inside the open drawer.
    // Links of a folded group are in the page but not visible, so they can't take it.
    const focusable = [
      ...panelRef.current.querySelectorAll<HTMLElement>('a[href], button:not(:disabled)'),
    ].filter((element) => element.getClientRects().length > 0);
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!first || !last) return;
    const current = document.activeElement;
    if (event.shiftKey && (current === first || current === panelRef.current)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && current === last) {
      event.preventDefault();
      first.focus();
    }
  }

  return (
    <div className="fixed inset-0 z-50 lg:hidden">
      <div aria-hidden="true" className="absolute inset-0 bg-black/50" onClick={onClose} />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label="Menu"
        tabIndex={-1}
        onKeyDown={onKeyDown}
        className="bg-surface relative flex h-full w-72 max-w-[85vw] flex-col outline-none"
      >
        {children}
      </div>
    </div>
  );
}

interface SidebarContentProps {
  groups: SocialNavGroup[];
  active: SocialNavItem | undefined;
  closedGroups: string[];
  onToggleGroup: (key: string) => void;
  /** Unread numbers by menu key. */
  badges: Record<string, number>;
  showDeveloperData: boolean;
  idPrefix: string;
  collapsed: boolean;
  onToggleCollapsed?: () => void;
  onNavigate?: () => void;
  onClose?: () => void;
}

const iconButton =
  'text-muted-foreground hover:bg-surface-muted hover:text-foreground rounded-lg p-2 transition';

function SidebarContent({
  groups,
  active,
  closedGroups,
  onToggleGroup,
  badges,
  showDeveloperData,
  idPrefix,
  collapsed,
  onToggleCollapsed,
  onNavigate,
  onClose,
}: SidebarContentProps) {
  const isTour = useGuidePointer() !== null;
  return (
    <>
      <div
        className={cn(
          'flex shrink-0 items-center gap-2 px-3 py-3',
          collapsed ? 'flex-col' : 'justify-between'
        )}
      >
        <Link
          href={socialAppHome}
          prefetch={false}
          onClick={onNavigate}
          title="Podosphere home"
          className="flex min-w-0 items-center gap-2.5"
        >
          <span
            aria-hidden="true"
            className="bg-primary text-primary-foreground flex size-8 shrink-0 items-center justify-center rounded-lg text-sm font-bold"
          >
            P
          </span>
          <span className={cn('truncate text-base font-bold', collapsed && 'sr-only')}>
            Podosphere
          </span>
        </Link>
        {onToggleCollapsed && (
          <button
            type="button"
            onClick={onToggleCollapsed}
            aria-expanded={!collapsed}
            aria-label={collapsed ? 'Expand menu' : 'Collapse menu'}
            title={collapsed ? 'Expand menu' : 'Collapse menu'}
            className={iconButton}
          >
            {collapsed ? (
              <PanelLeftOpen className="size-4" />
            ) : (
              <PanelLeftClose className="size-4" />
            )}
          </button>
        )}
        {onClose && (
          <button type="button" onClick={onClose} aria-label="Close menu" className={iconButton}>
            <X className="size-5" />
          </button>
        )}
      </div>

      <nav
        aria-label="Main menu"
        className={cn(
          'min-h-0 flex-1 overflow-y-auto px-2',
          // On a phone the card of the tour lies over the end of the menu.
          onClose && isTour ? 'pb-[50dvh]' : 'pb-3'
        )}
      >
        {groups.map((group) => {
          const listId = `${idPrefix}-${group.key}`;
          const open = collapsed || !group.label || !closedGroups.includes(group.key);
          return (
            <div
              key={group.key}
              className={cn(collapsed && group.label && 'border-border mt-2 border-t pt-2')}
            >
              {group.label && !collapsed && (
                <button
                  type="button"
                  onClick={() => onToggleGroup(group.key)}
                  aria-expanded={open}
                  aria-controls={listId}
                  className="text-muted-foreground hover:text-foreground mt-3 flex w-full items-center justify-between rounded-lg px-3 py-1.5 text-xs font-semibold transition"
                >
                  {group.label}
                  <ChevronDown
                    aria-hidden="true"
                    className={cn('size-3.5 transition-transform', !open && '-rotate-90')}
                  />
                </button>
              )}
              <ul
                id={listId}
                hidden={!open}
                aria-label={group.label ?? undefined}
                className="space-y-0.5"
              >
                {group.items.map((item) => (
                  <li key={item.key}>
                    <SidebarLink
                      item={item}
                      active={item.key === active?.key}
                      collapsed={collapsed}
                      badge={badges[item.key]}
                      onNavigate={onNavigate}
                    />
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </nav>

      {showDeveloperData && active && (
        <SectionBackendPanel
          sectionKey={active.sectionKey}
          sectionLabel={active.label}
          collapsed={collapsed}
        />
      )}
    </>
  );
}

function SidebarLink({
  item,
  active,
  collapsed,
  badge = 0,
  onNavigate,
}: {
  item: SocialNavItem;
  active: boolean;
  collapsed: boolean;
  badge?: number;
  onNavigate?: () => void;
}) {
  const Icon = item.icon;
  const linkRef = useRef<HTMLAnchorElement>(null);
  /** The tour of the guide shows this item. */
  const isPointedAt = useGuidePointer() === item.key;
  const isInDrawer = onNavigate !== undefined;

  useEffect(() => {
    if (!isPointedAt) return;
    // A frame later: the group of the page that opens is unfolded only then.
    const frame = requestAnimationFrame(() =>
      // In the menu of a phone the card of the tour covers the lower half.
      linkRef.current?.scrollIntoView({ block: isInDrawer ? 'center' : 'nearest' })
    );
    return () => cancelAnimationFrame(frame);
  }, [isPointedAt, isInDrawer, active]);

  return (
    <Link
      ref={linkRef}
      data-guide-nav={item.key}
      href={item.href}
      prefetch={false}
      onClick={onNavigate}
      aria-current={active ? 'page' : undefined}
      title={collapsed ? item.label : undefined}
      className={cn(
        'flex items-center gap-3 rounded-lg py-2 text-[13px] font-medium transition',
        collapsed ? 'justify-center px-0' : 'px-3',
        active
          ? 'bg-foreground text-background'
          : 'text-muted-foreground hover:bg-surface-muted hover:text-foreground',
        isPointedAt && 'ring-ai ring-3 ring-inset'
      )}
    >
      <span className="relative shrink-0">
        <Icon aria-hidden="true" className={collapsed ? 'size-5' : 'size-4'} />
        {collapsed && <RailBadge count={badge} />}
      </span>
      <span className={cn('truncate', collapsed && 'sr-only')}>{item.label}</span>
      {!collapsed && badge > 0 && (
        <span className="bg-danger ml-auto shrink-0 rounded-full px-1.5 text-[11px] leading-5 font-semibold text-white">
          {badge > 99 ? '99+' : badge}
          <span className="sr-only"> unread</span>
        </span>
      )}
    </Link>
  );
}

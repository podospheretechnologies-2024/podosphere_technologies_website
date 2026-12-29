'use client';

import { LogOut, Menu, Moon, Sun } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { apiFetch } from '@/shared/lib/fetcher';
import { cn } from '@/shared/lib/cn';
import { findActiveNavItem, socialAppHome } from '../../config/app-nav';
import { usePostRights } from '../../hooks/use-client-rights';
import type { ClientScopeState } from '../../hooks/use-client-scope';
import { useChatUnread } from '../../hooks/use-team-chat';
import { revalidatePosts } from '../../lib/posts.client';
import { Guide } from '../guide/guide';
import { PostComposer } from '../posts/composer/post-composer';
import { AppSidebar } from './app-sidebar';
import { ChannelsPanel } from './channels-panel';
import { ClientScopeProvider } from './client-scope-provider';
import { ClientSwitcher } from './client-switcher';
import { NotificationsBell } from './notifications-bell';
import { SuccessToast } from './success-toast';
import { WorkspaceRoleProvider, type WorkspaceRole } from './workspace-role-context';

const THEME_STORAGE_KEY = 'podosphere-social-theme';

type SocialTheme = 'dark' | 'light';

interface SocialShellProps {
  children: ReactNode;
  userName: string;
  organizationName: string;
  organizationSlug: string;
  workspaceRole: WorkspaceRole;
  initialClientScope?: ClientScopeState | null;
}

function SocialShellBody({ children, userName, organizationName }: SocialShellProps) {
  const { canDraft } = usePostRights();
  const pathname = usePathname();
  const navItem = findActiveNavItem(pathname, useSearchParams());
  const chatUnread = useChatUnread();
  const [composerOpen, setComposerOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [theme, setTheme] = useState<SocialTheme>('dark');
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const closeMenu = useCallback(() => {
    setMenuOpen(false);
    menuButtonRef.current?.focus();
  }, []);

  useEffect(() => {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === 'light' || stored === 'dark') {
      setTheme(stored);
    }
  }, []);

  useEffect(() => {
    if (!toast) {
      return;
    }
    const timer = window.setTimeout(() => setToast(null), 2800);
    return () => window.clearTimeout(timer);
  }, [toast]);

  function changeTheme(next: SocialTheme) {
    setTheme(next);
    window.localStorage.setItem(THEME_STORAGE_KEY, next);
  }

  async function logout() {
    setLoggingOut(true);
    await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
    // A full page load: the next person in this tab must not find these chats in memory.
    window.location.replace('/login?next=%2Fdashboard');
  }

  return (
    <div
      className={cn(
        'theme-social bg-background text-foreground group/shell relative flex min-h-screen flex-col p-3',
        theme === 'light' && 'theme-social-light'
      )}
    >
      <div className="flex min-h-0 flex-1 gap-2">
        <AppSidebar mobileOpen={menuOpen} onCloseMobile={closeMenu} />
        <div className="bg-border flex min-w-0 flex-1 flex-col gap-px overflow-hidden rounded-xl">
          <header className="bg-surface relative flex min-h-16 shrink-0 flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2 md:flex-nowrap md:px-5">
            <button
              ref={menuButtonRef}
              type="button"
              onClick={() => setMenuOpen(true)}
              aria-haspopup="dialog"
              aria-expanded={menuOpen}
              aria-label="Open menu"
              className="text-muted-foreground hover:bg-surface-muted hover:text-foreground relative rounded-lg p-2 transition lg:hidden"
            >
              <Menu className="size-5" />
              {chatUnread > 0 && (
                <span className="bg-danger absolute top-1 right-1 size-2 rounded-full">
                  <span className="sr-only">{chatUnread} unread chat messages</span>
                </span>
              )}
            </button>
            <Link
              href={socialAppHome}
              prefetch={false}
              className="flex shrink-0 items-center lg:hidden"
              title="Podosphere"
            >
              <span className="bg-primary text-primary-foreground flex size-8 items-center justify-center rounded-lg text-sm font-bold">
                P
              </span>
            </Link>
            <h1 className="min-w-0 flex-1 truncate text-xl font-semibold">
              {navItem?.label ?? 'Social'}
            </h1>
            <div className="flex min-w-0 flex-wrap items-center gap-2 sm:gap-3">
              <ClientSwitcher />
              <NotificationsBell />
              <div
                role="group"
                aria-label="Color mode"
                className="border-border bg-surface-muted/60 flex h-7 items-center rounded-md border p-px"
              >
                <button
                  type="button"
                  onClick={() => changeTheme('light')}
                  aria-pressed={theme === 'light'}
                  title="Light mode"
                  className={cn(
                    'inline-flex h-6 items-center gap-1 rounded px-2 text-[11px] leading-none font-medium transition',
                    theme === 'light'
                      ? 'bg-surface text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  <Sun className="size-3" />
                  Light
                </button>
                <button
                  type="button"
                  onClick={() => changeTheme('dark')}
                  aria-pressed={theme === 'dark'}
                  title="Dark mode"
                  className={cn(
                    'inline-flex h-6 items-center gap-1 rounded px-2 text-[11px] leading-none font-medium transition',
                    theme === 'dark'
                      ? 'bg-surface text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  <Moon className="size-3" />
                  Dark
                </button>
              </div>
              <div className="hidden text-right leading-tight sm:block">
                <p className="text-sm font-medium">{userName}</p>
                <p className="text-muted-foreground text-xs">{organizationName}</p>
              </div>
              <button
                type="button"
                onClick={logout}
                disabled={loggingOut}
                title="Log out"
                className="text-muted-foreground hover:bg-surface-muted hover:text-foreground rounded-lg p-2 transition"
              >
                <LogOut className="size-4" />
              </button>
            </div>
          </header>
          <div className="flex min-h-0 flex-1 gap-px">
            {navItem?.showChannelsPanel && (
              <ChannelsPanel onCreatePost={canDraft ? () => setComposerOpen(true) : undefined} />
            )}
            {/* Room at the end while a card of the guide lies over the page. */}
            <main className="bg-surface min-w-0 flex-1 overflow-y-auto p-5 pb-24 group-has-[[data-guide-card=folded]]/shell:pb-36 group-has-[[data-guide-card=open]]/shell:pb-[55dvh] print:pb-24!">
              {children}
            </main>
          </div>
        </div>
      </div>

      {toast && <SuccessToast message={toast} />}
      <Guide isMenuOpen={menuOpen} onMenu={(open) => (open ? setMenuOpen(true) : closeMenu())} />

      {canDraft ? (
        <PostComposer
          open={composerOpen}
          group={null}
          onClose={() => setComposerOpen(false)}
          onSaved={() => {
            setComposerOpen(false);
            setToast('Added successfully');
            void revalidatePosts();
          }}
        />
      ) : null}
    </div>
  );
}

export function SocialShell(props: SocialShellProps) {
  return (
    <Suspense fallback={<div className="theme-social bg-background min-h-screen" />}>
      <ClientScopeProvider initial={props.initialClientScope}>
        <WorkspaceRoleProvider role={props.workspaceRole}>
          <SocialShellBody {...props} />
        </WorkspaceRoleProvider>
      </ClientScopeProvider>
    </Suspense>
  );
}

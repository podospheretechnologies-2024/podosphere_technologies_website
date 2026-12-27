import Link from 'next/link';
import { cn } from '@/shared/lib/cn';

const INBOX_ROUTE = '/dashboard/social/inbox';

const TABS = [
  { id: 'chats', label: 'Chats' },
  { id: 'auto-replies', label: 'Auto replies' },
  { id: 'website-chat', label: 'Website chat' },
  { id: 'saved-replies', label: 'Saved replies' },
  { id: 'report', label: 'Report' },
] as const;

export type InboxTab = (typeof TABS)[number]['id'];

export function inboxTabHref(tab: InboxTab): string {
  return tab === 'chats' ? INBOX_ROUTE : `${INBOX_ROUTE}?tab=${tab}`;
}

/** The tab named in the address; anything unknown is the chats. */
export function toInboxTab(value: unknown): InboxTab {
  return TABS.find((tab) => tab.id === value)?.id ?? 'chats';
}

export function InboxTabs({ active }: { active: InboxTab }) {
  return (
    <nav aria-label="Inbox" className="border-border flex flex-wrap gap-x-6 gap-y-2 border-b">
      {TABS.map(({ id, label }) => (
        <Link
          key={id}
          href={inboxTabHref(id)}
          aria-current={active === id ? 'page' : undefined}
          className={cn(
            'border-b-2 pb-3 text-sm font-medium transition',
            active === id
              ? 'border-primary text-foreground'
              : 'text-muted-foreground hover:text-foreground border-transparent'
          )}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}

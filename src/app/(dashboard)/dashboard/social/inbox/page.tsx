import type { Metadata } from 'next';
import Link from 'next/link';
import { AutoRepliesPanel } from '@/modules/social/components/inbox/auto-replies-panel';
import { InboxPanel } from '@/modules/social/components/inbox/inbox-panel';
import { PageHeader } from '@/shared/components/ui/page-header';
import { cn } from '@/shared/lib/cn';

export const metadata: Metadata = { title: 'Inbox' };

const TABS = [
  { id: 'chats', label: 'Chats', href: '/dashboard/social/inbox' },
  { id: 'auto-replies', label: 'Auto replies', href: '/dashboard/social/inbox?tab=auto-replies' },
];

interface InboxPageProps {
  searchParams: Promise<{ tab?: string; thread?: string | string[] }>;
}

export default async function InboxPage({ searchParams }: InboxPageProps) {
  const { tab, thread } = await searchParams;
  const active = tab === 'auto-replies' ? 'auto-replies' : 'chats';

  return (
    <div className="space-y-4">
      <PageHeader
        title="Inbox"
        description="Instagram and Facebook messages and comments of all your clients in one place."
      />
      <nav aria-label="Inbox" className="border-border flex gap-6 border-b">
        {TABS.map((item) => (
          <Link
            key={item.id}
            href={item.href}
            aria-current={active === item.id ? 'page' : undefined}
            className={cn(
              'border-b-2 pb-3 text-sm font-medium transition',
              active === item.id
                ? 'border-primary text-foreground'
                : 'text-muted-foreground hover:text-foreground border-transparent'
            )}
          >
            {item.label}
          </Link>
        ))}
      </nav>
      {active === 'auto-replies' ? (
        <AutoRepliesPanel />
      ) : (
        <InboxPanel threadId={typeof thread === 'string' ? thread : null} />
      )}
    </div>
  );
}

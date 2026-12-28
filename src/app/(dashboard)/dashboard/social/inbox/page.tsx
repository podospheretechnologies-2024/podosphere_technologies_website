import type { Metadata } from 'next';
import { AutoRepliesPanel } from '@/modules/social/components/inbox/auto-replies-panel';
import { InboxPanel } from '@/modules/social/components/inbox/inbox-panel';
import { InboxTabs, toInboxTab } from '@/modules/social/components/inbox/inbox-tabs';
import { ReportPanel } from '@/modules/social/components/inbox/report-panel';
import { SavedRepliesPanel } from '@/modules/social/components/inbox/saved-replies-panel';
import { WebsiteChatPanel } from '@/modules/social/components/inbox/website-chat-panel';
import { PageHeader } from '@/shared/components/ui/page-header';
import { getAccess } from '@/shared/server/access';

export const metadata: Metadata = { title: 'Inbox' };

interface InboxPageProps {
  searchParams: Promise<{ tab?: string | string[]; thread?: string | string[] }>;
}

export default async function InboxPage({ searchParams }: InboxPageProps) {
  const { tab, thread } = await searchParams;
  const active = toInboxTab(tab);
  // Saved replies can hold the name of the person who sends them.
  const access = await getAccess().catch(() => null);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Inbox"
        description="Instagram, Facebook and website chats of all your clients in one place."
      />
      <InboxTabs active={active} />
      {active === 'chats' && (
        <InboxPanel
          threadId={typeof thread === 'string' ? thread : null}
          userName={access?.user.name ?? null}
        />
      )}
      {active === 'auto-replies' && <AutoRepliesPanel />}
      {active === 'website-chat' && <WebsiteChatPanel />}
      {active === 'saved-replies' && <SavedRepliesPanel />}
      {active === 'report' && <ReportPanel />}
    </div>
  );
}

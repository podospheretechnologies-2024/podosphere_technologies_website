import type { Metadata } from 'next';
import { AgencyChatPanel } from '@/modules/social/components/client-chat/agency-chat-panel';
import { PageHeader } from '@/shared/components/ui/page-header';

export const metadata: Metadata = { title: 'Client chat' };

type Params = { chat?: string | string[]; post?: string | string[]; request?: string | string[] };

const single = (value: string | string[] | undefined) =>
  (Array.isArray(value) ? value[0] : value)?.trim() || undefined;

/** `?chat=` opens one client. `?post=` or `?request=` says what the next message is about. */
export default async function ClientChatPage(props: { searchParams: Promise<Params> }) {
  const params = await props.searchParams;
  return (
    <div className="space-y-5">
      <PageHeader
        title="Client chat"
        description="Messages between your team and your clients in their portal."
      />
      <AgencyChatPanel
        clientId={single(params.chat)}
        postGroup={single(params.post)}
        requestId={single(params.request)}
      />
    </div>
  );
}

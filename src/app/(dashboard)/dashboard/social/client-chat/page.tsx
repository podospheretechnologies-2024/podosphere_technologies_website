import type { Metadata } from 'next';
import { ChatPanel } from '@/modules/social/components/team-chat/chat-panel';
import { PageHeader } from '@/shared/components/ui/page-header';

export const metadata: Metadata = { title: 'Chat' };

type Param = string | string[] | undefined;
type Params = { chat?: Param; team?: Param; post?: Param; request?: Param };

const single = (value: Param) => (Array.isArray(value) ? value[0] : value)?.trim() || undefined;

/**
 * `?chat=` opens one client and `?team=` a chat inside the team. `?post=` or `?request=` says what
 * the next message to the client is about.
 */
export default async function ChatPage(props: { searchParams: Promise<Params> }) {
  const params = await props.searchParams;
  return (
    <div>
      <PageHeader
        title="Chat"
        description="Clients, teammates and groups in one place. Clients never see team notes or team chats."
      />
      <ChatPanel
        clientId={single(params.chat)}
        teamChatId={single(params.team)}
        postGroup={single(params.post)}
        requestId={single(params.request)}
      />
    </div>
  );
}

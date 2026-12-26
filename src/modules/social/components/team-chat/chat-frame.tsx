import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { ApiError } from '@/shared/lib/fetcher';
import { CHAT_PAGE } from '../../lib/team-chat.client';

/** Top line of an open chat, with the way back to the list on a phone. */
export function ChatHeader({
  avatar,
  title,
  subtitle,
  action,
}: {
  avatar?: ReactNode;
  title: string;
  subtitle?: string;
  action?: ReactNode;
}) {
  return (
    <header className="border-border flex items-center gap-2.5 border-b px-3 py-2.5">
      <Link
        href={CHAT_PAGE}
        scroll={false}
        prefetch={false}
        aria-label="Back to chats"
        className="text-muted-foreground hover:text-foreground -ml-1 rounded-full p-1.5 lg:hidden"
      >
        <ArrowLeft className="size-5" aria-hidden />
      </Link>
      {avatar}
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-sm font-semibold">{title}</h2>
        {subtitle && <p className="text-muted-foreground truncate text-xs">{subtitle}</p>}
      </div>
      {action}
    </header>
  );
}

export const LOG_CLASS = 'min-h-0 flex-1 px-3 py-2 sm:px-4';

/** Instead of a chat that was taken away while it was open. */
export function ChatGone({ error }: { error: unknown }) {
  return (
    <>
      <ChatHeader title="Chat" />
      <p role="alert" className="text-muted-foreground p-4 text-sm">
        {error instanceof ApiError && error.status === 403
          ? error.message
          : 'This chat does not exist or you no longer have access to it.'}
      </p>
    </>
  );
}

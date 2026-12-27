'use client';

import { useChatAdSource } from '../../hooks/use-meta-events';
import { formatDateTime } from '../../lib/inbox.client';

/** Only Facebook and Instagram say which ad a chat came from. */
const PLATFORMS = ['facebook', 'instagram'];

export function ChatAdSource({ chat }: { chat: { id: string; platform: string } }) {
  const { data } = useChatAdSource(PLATFORMS.includes(chat.platform) ? chat.id : null);
  if (!data?.source) return null;
  const { title, adId, at } = data.source;
  return (
    <p className="[overflow-wrap:anywhere]">
      Started from an ad: {title ?? adId}
      <span className="text-muted-foreground block text-xs">{formatDateTime(at)}</span>
    </p>
  );
}

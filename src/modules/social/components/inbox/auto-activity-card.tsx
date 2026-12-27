import Link from 'next/link';
import { Card } from '@/shared/components/ui/card';
import { cn } from '@/shared/lib/cn';
import { formatDateTime } from '../../lib/inbox.client';
import type { InboxAutoLogItem } from '../../types/inbox';
import { PlatformMark } from './chat-avatar';
import { Chip } from './inbox-fields';

const STATUS_LABELS: Record<string, string> = {
  pending: 'Sending',
  sent: 'Sent',
  failed: 'Not sent',
  draft: 'Draft for your team',
  handover: 'Person takes over',
};

export function AutoActivityCard({ items }: { items: InboxAutoLogItem[] }) {
  return (
    <Card>
      <h2 className="text-base font-semibold">Recent activity</h2>
      <p className="text-muted-foreground mb-4 text-sm">What the auto replies did last.</p>
      {items.length === 0 ? (
        <p className="text-muted-foreground text-sm">Nothing yet.</p>
      ) : (
        <ul className="divide-border max-h-96 divide-y overflow-y-auto" tabIndex={0}>
          {items.map((item) => (
            <li key={item.id} className="space-y-1 py-2.5 text-sm first:pt-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <PlatformMark platform={item.platform} />
                <Link
                  href={`/dashboard/social/inbox?thread=${item.threadId}`}
                  className="min-w-0 truncate font-medium underline-offset-2 hover:underline"
                >
                  {item.contactName ?? 'Someone'}
                </Link>
                <Chip tone={item.status === 'failed' ? 'danger' : 'plain'}>
                  {STATUS_LABELS[item.status] ?? item.status}
                </Chip>
                <span className="text-muted-foreground text-xs">
                  {item.action === 'comment' ? 'Public answer' : 'Private message'}
                  {item.ruleName && `, ${item.ruleName}`}
                </span>
              </div>
              {item.body && (
                <p className="line-clamp-2 text-xs [overflow-wrap:anywhere]">{item.body}</p>
              )}
              {item.error && (
                <p
                  className={cn(
                    'text-xs [overflow-wrap:anywhere]',
                    item.status === 'failed' ? 'text-danger' : 'text-muted-foreground'
                  )}
                >
                  {item.error}
                </p>
              )}
              <p className="text-muted-foreground text-xs">{formatDateTime(item.createdAt)}</p>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

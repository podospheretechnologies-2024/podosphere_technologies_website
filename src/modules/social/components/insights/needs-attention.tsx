'use client';

import Link from 'next/link';
import { SOCIAL_BASE_PATH } from '../../config/navigation';
import { useInsights } from '../../hooks/use-insights';
import { attentionItems } from '../../lib/insights';
import { Empty, Panel, Pill } from '../growth/growth-ui';
import { SourceLinkButton } from './source-link-button';

const SHOWN = 6;

/** Home: what is broken or not connected, with the button that opens the right page. */
export function NeedsAttention() {
  const { data, error } = useInsights({ preset: '7d' });
  if (data && data.clients.length === 0) return null;
  const items = data ? attentionItems(data) : [];
  const hidden = items.slice(SHOWN);
  const hiddenPosts = hidden.filter((item) => item.about === 'posts').length;
  const hiddenSources = hidden.length - hiddenPosts;

  return (
    <Panel
      title="Needs attention"
      action={
        <Link href={`${SOCIAL_BASE_PATH}/insights`} className="text-sm font-medium underline">
          See all insights
        </Link>
      }
    >
      {error ? (
        <p className="text-danger text-sm">{error.message}</p>
      ) : !data ? (
        <Empty>Checking your posts and connections…</Empty>
      ) : items.length === 0 ? (
        <Empty>No failed posts, and no missing or expired connections.</Empty>
      ) : (
        <ul className="divide-border divide-y">
          {items.slice(0, SHOWN).map((item) => (
            <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
              <div className="min-w-0 flex-1 basis-60">
                <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                  {item.title}
                  <Pill tone={item.tone}>{item.tone === 'bad' ? 'Needs fixing' : 'Not connected'}</Pill>
                </p>
                <p className="text-muted-foreground text-sm break-words">{item.detail}</p>
              </div>
              <SourceLinkButton link={item.link} clientId={item.clientId} />
            </li>
          ))}
        </ul>
      )}
      {hiddenPosts > 0 && (
        <Empty>
          And {hiddenPosts} more client{hiddenPosts === 1 ? '' : 's'} with failed posts in the{' '}
          <Link href={`${SOCIAL_BASE_PATH}/calendar`} className="underline">
            Calendar
          </Link>
          .
        </Empty>
      )}
      {hiddenSources > 0 && <Empty>And {hiddenSources} more on the Insights page.</Empty>}
    </Panel>
  );
}

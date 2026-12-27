import { apiFetch } from '@/shared/lib/fetcher';
import type { WebhookRefreshResult } from '../types/meta-events';

export function refreshMetaWebhooks(): Promise<WebhookRefreshResult> {
  return apiFetch<WebhookRefreshResult>('/api/social/meta/webhooks', { method: 'POST' });
}

const counted = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

/** "Updated 3 Pages. Meta refused: message_reads." */
export function webhookRefreshText({ app, pages, adAccounts }: WebhookRefreshResult): string {
  const updated = pages.filter((page) => page.ok);
  const accounts = adAccounts.filter((account) => account.ok).length;
  const failed = [...app, ...pages, ...adAccounts].filter((target) => !target.ok);
  // Where nothing worked, the reason says more than the list of fields.
  const refused = [
    ...new Set([...app, ...updated].flatMap((target) => (target.ok ? (target.refused ?? []) : []))),
  ];
  return [
    `Updated ${counted(updated.length, 'Page', 'Pages')}${
      accounts > 0 ? ` and ${counted(accounts, 'ad account', 'ad accounts')}` : ''
    }.`,
    ...(refused.length > 0 ? [`Meta refused: ${refused.join(', ')}.`] : []),
    ...failed.map(({ target, detail }) => `${target}: ${detail ?? 'not updated'}`),
  ].join('\n');
}

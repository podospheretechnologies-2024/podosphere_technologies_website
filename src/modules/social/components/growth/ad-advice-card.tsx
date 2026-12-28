'use client';

import type { AdAdvice, AdVerdict } from '../../server/ads/ad-advice';
import type { AdAdviceDto } from '../../server/ads/ad-advice.service';
import { useClientScope } from '../../hooks/use-client-scope';
import { useGrowth } from './growth-api';
import { Empty, ErrorLine, Panel, Pill } from './growth-ui';

const VERDICTS: Record<AdVerdict, { label: string; tone: string }> = {
  scale: { label: 'Achha', tone: 'good' },
  keep: { label: 'Theek', tone: 'good' },
  watch: { label: 'Nazar rakhein', tone: 'warn' },
  fix: { label: 'Theek karein', tone: 'bad' },
  wait: { label: 'Abhi rukein', tone: 'info' },
};

const day = (value: string) =>
  new Date(`${value}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const periodText = ({ from, to }: AdAdvice['period']) => `${day(from)} se ${day(to)}`;

/** Suggestions only: this card has no button that touches an ad. Shows nothing when switched off. */
export function AdAdviceCard({ className }: { className?: string }) {
  const { selectedClientId } = useClientScope();
  const { data, error } = useGrowth<AdAdviceDto>(selectedClientId ? '/ad-advice' : null);
  if (!selectedClientId || (!error && !data?.enabled)) return null;

  return (
    <Panel
      title="Ad suggestions"
      className={className}
      action={<span className="text-muted-foreground text-xs">Suggestions only. Nothing here changes a budget or pauses an ad by itself.</span>}
    >
      <ErrorLine error={error?.message ?? null} />
      {data && !data.accounts.length && <Empty>Is client ka koi active Meta campaign nahi mila.</Empty>}
      {data?.accounts.map((account) => (
        <div key={account.id} className="flex flex-col gap-3">
          {data.accounts.length > 1 && <h3 className="text-sm font-semibold">{account.name}</h3>}
          {account.message && <p className="text-sm">{account.message}</p>}
          {account.advice && (
            <>
              <p className="text-sm font-medium">{account.advice.topLine}</p>
              <ul className="flex flex-col gap-3">
                {account.advice.items.map((item) => (
                  <li key={item.id} className="border-border flex flex-col gap-1 border-t pt-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="min-w-0 text-sm font-semibold break-words">{item.name}</span>
                      {item.verdict ? (
                        <Pill tone={VERDICTS[item.verdict].tone}>{VERDICTS[item.verdict].label}</Pill>
                      ) : (
                        <Pill>Jaankari kam hai</Pill>
                      )}
                    </div>
                    <p className="text-sm">{item.line}</p>
                    <p className="text-muted-foreground text-xs tabular-nums">
                      {[periodText(account.advice!.period), ...item.facts].join(' · ')}
                    </p>
                  </li>
                ))}
              </ul>
              {account.advice.idleCount > 0 && (
                <Empty>{account.advice.idleCount} active campaign par is dauran kharcha nahi hua, isliye yahan nahi dikhaya.</Empty>
              )}
            </>
          )}
          {account.fetchedAt && (
            <p className="text-muted-foreground text-xs">
              Data Meta se aaya:{' '}
              {new Date(account.fetchedAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}. Aaj ka adhoora din shamil nahi hai.
            </p>
          )}
        </div>
      ))}
      {data?.targetNote && <p className="text-muted-foreground text-xs">{data.targetNote}</p>}
    </Panel>
  );
}

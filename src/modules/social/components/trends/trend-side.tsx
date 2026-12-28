'use client';

import Link from 'next/link';
import { formatOccasionDate } from '../../config/festival-calendar';
import { SOCIAL_BASE_PATH } from '../../config/navigation';
import { trendTimeLabel } from '../../lib/trends.client';
import type { TrendOccasion, TrendSourceItem } from '../../types/trend';
import { Empty, Panel } from '../growth/growth-ui';

function daysLabel(days: number): string {
  if (days === 0) return 'today';
  return days === 1 ? 'tomorrow' : `in ${days} days`;
}

/** Festivals and days, which are known in advance and so are no trends. */
export function TrendOccasions({ occasions }: { occasions: readonly TrendOccasion[] }) {
  return (
    <Panel title="Coming up">
      {occasions.length === 0 ? (
        <Empty>No occasion in the next weeks.</Empty>
      ) : (
        <ul className="space-y-2 text-sm">
          {occasions.map(({ id, name, date, daysUntil }) => (
            <li key={`${id}:${date}`}>
              <Link
                href={`${SOCIAL_BASE_PATH}/calendar?day=${date}`}
                className="font-medium hover:underline"
              >
                {name}
              </Link>
              <span className="text-muted-foreground block text-xs">
                {formatOccasionDate(date)} · {daysLabel(daysUntil)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

export function TrendSources({ sources }: { sources: readonly TrendSourceItem[] }) {
  return (
    <Panel title="Where this comes from">
      <ul className="space-y-3 text-sm">
        {sources.map((source) => (
          <li key={source.id} className="break-words">
            <span className="font-medium">{source.name}</span>
            <span
              className={
                source.failed ? 'text-danger block text-xs' : 'text-muted-foreground block text-xs'
              }
            >
              {source.failed && 'The last read failed. '}
              {source.lastOkAt ? `Last read ${trendTimeLabel(source.lastOkAt)}` : 'Not read yet'}
            </span>
            {source.note && (
              <span className="text-muted-foreground block text-xs">{source.note}</span>
            )}
          </li>
        ))}
      </ul>
      {!sources.some((source) => source.origin === 'COMPETITOR') && (
        <p className="text-muted-foreground text-xs">
          This client follows no competitor accounts yet. Add them on the{' '}
          <Link
            href={`${SOCIAL_BASE_PATH}/analytics?tab=audience`}
            className="text-primary hover:underline"
          >
            Instagram & Facebook page
          </Link>
          .
        </p>
      )}
    </Panel>
  );
}

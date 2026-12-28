import { cn } from '@/shared/lib/cn';
import { postExtraStats } from '../../lib/daily-stats';
import type { PostExtraMetrics } from '../../types/analytics';

/** Second row of a post: only the numbers this kind of post has. */
export function PostExtraChips({
  extra,
  className,
}: {
  extra: PostExtraMetrics | null;
  className?: string;
}) {
  const stats = postExtraStats(extra);
  if (stats.length === 0) return null;
  return (
    <ul className={cn('flex flex-wrap gap-1.5', className)}>
      {stats.map(({ label, value }) => (
        <li
          key={label}
          className="bg-surface-muted text-muted-foreground rounded-full px-2.5 py-0.5 text-xs tabular-nums"
        >
          {label} <strong className="text-foreground font-semibold">{value}</strong>
        </li>
      ))}
    </ul>
  );
}

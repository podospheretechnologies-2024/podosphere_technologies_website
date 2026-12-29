import type { ReviewFinding } from '../../types/ai-team';
import { Pill } from '../growth/growth-ui';

/** What the reviewer found in one place, with what to do about it. */
export function FindingsList({ findings }: { findings: readonly ReviewFinding[] }) {
  if (findings.length === 0) return null;
  return (
    <ul className="space-y-2">
      {findings.map((finding, index) => (
        <li key={index} className="border-border space-y-1 rounded-lg border p-3 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <Pill tone={finding.weight === 'must' ? 'bad' : 'warn'}>
              {finding.weight === 'must' ? 'To fix' : 'Worth a look'}
            </Pill>
            <span className="text-muted-foreground text-xs">
              {finding.by === 'rule' ? 'Found by a fixed rule' : 'Found by AI'}
            </span>
          </div>
          <p className="break-words">{finding.problem}</p>
          {finding.fix && (
            <p className="break-words">
              <span className="text-muted-foreground">How to fix it: </span>
              {finding.fix}
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}

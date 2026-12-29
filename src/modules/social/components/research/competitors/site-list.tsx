import { Button } from '@/shared/components/ui/button';
import { COMPETITOR_SITES_MAX } from '../../../config/ai-team';
import type { CompetitorSite } from '../../../types/research';
import { PageLinks } from '../../ai-team/team-ui';
import { Empty, Panel } from '../../growth/growth-ui';
import type { Removing } from './compare-ui';

interface SiteListProps {
  sites: readonly CompetitorSite[];
  onRemove?: (removing: Removing) => void;
}

export function SiteList({ sites, onRemove }: SiteListProps) {
  return (
    <Panel title={`Websites (${sites.length} of ${COMPETITOR_SITES_MAX})`}>
      {sites.length === 0 ? (
        <Empty>No website yet. The report reads them to see offers and topics.</Empty>
      ) : (
        <ul className="divide-border divide-y">
          {sites.map((site) => (
            <li key={site.id} className="flex items-center gap-3 py-2 first:pt-0 last:pb-0">
              <div className="min-w-0 flex-1 text-sm">
                <p className="truncate font-medium">{site.name}</p>
                <div className="text-xs">
                  <PageLinks sources={[site.url]} />
                </div>
              </div>
              {onRemove && (
                <Button
                  variant="danger-ghost"
                  aria-label={`Remove ${site.name}`}
                  onClick={() => onRemove({ kind: 'site', id: site.id, name: site.name })}
                >
                  Remove
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

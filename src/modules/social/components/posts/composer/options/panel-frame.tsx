import type { ReactNode } from 'react';
import type { ChannelItem } from '../../../../types/integration';
import { ProviderMark } from '../../../channels/provider-mark';

/** The card around the fields of one channel. */
export function PanelFrame({
  integration,
  children,
}: {
  integration: ChannelItem;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={`${integration.providerName} options for ${integration.name}`}
      className="border-border bg-surface space-y-3 rounded-lg border p-3"
    >
      <h3 className="flex items-center gap-2 text-sm font-medium">
        <ProviderMark
          identifier={integration.providerIdentifier}
          name={integration.providerName}
          size="sm"
        />
        <span className="min-w-0 truncate">
          {integration.providerName} · {integration.name}
        </span>
      </h3>
      {children}
    </section>
  );
}

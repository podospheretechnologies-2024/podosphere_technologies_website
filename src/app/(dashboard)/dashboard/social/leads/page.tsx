import type { Metadata } from 'next';
import { LeadsPanel } from '@/modules/social/components/inbox/leads-panel';
import { PageHeader } from '@/shared/components/ui/page-header';

export const metadata: Metadata = { title: 'Leads' };

export default async function LeadsPage({
  searchParams,
}: {
  searchParams: Promise<{ lead?: string | string[] }>;
}) {
  // An alert about a new lead opens that lead.
  const { lead } = await searchParams;
  return (
    <div className="space-y-5">
      <PageHeader
        title="Leads"
        description="People who filled in a lead form or wrote from an ad."
      />
      <LeadsPanel leadId={typeof lead === 'string' ? lead : ''} />
    </div>
  );
}

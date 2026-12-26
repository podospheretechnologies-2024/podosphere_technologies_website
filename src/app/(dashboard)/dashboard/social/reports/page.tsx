import type { Metadata } from 'next';
import { ReportsPanel } from '@/modules/social/components/reports/reports-panel';
import { PageHeader } from '@/shared/components/ui/page-header';
import { getAccess } from '@/shared/server/access';

export const metadata: Metadata = { title: 'Reports' };

export default async function ReportsPage() {
  // Sending to a client is an agency-admin action; members only see the status.
  const access = await getAccess().catch(() => null);
  const canSend = access?.role === 'OWNER' || access?.role === 'ADMIN';

  return (
    <div className="space-y-5">
      <PageHeader
        title="Client reports"
        description="Monthly summaries from published posts, leads and inbox activity."
      />
      <ReportsPanel canSend={canSend} />
    </div>
  );
}

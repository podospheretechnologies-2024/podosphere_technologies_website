import { ChevronLeft } from 'lucide-react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { PortalDocumentView } from '@/modules/social/components/portal/documents/portal-document-view';
import { PortalShell } from '@/modules/social/components/shell/portal-shell';
import { portalDocumentService } from '@/modules/social/server/documents/portal-document.service';
import { portalContentService } from '@/modules/social/server/portal/portal-content.service';
import { requirePortalPage } from '@/modules/social/server/portal/portal-page';
import { HttpError } from '@/shared/server/http-error';

/** One document that was sent to this client. */
export default async function PortalDocumentPage(props: {
  params: Promise<{ documentId: string }>;
}) {
  const { documentId } = await props.params;
  const ctx = await requirePortalPage('content');
  const [document, timeZone] = await Promise.all([
    portalDocumentService.get(ctx, documentId).catch((error) => {
      if (error instanceof HttpError && error.status === 404) notFound();
      throw error;
    }),
    portalContentService.timeZone(ctx.organizationId),
  ]);
  return (
    <PortalShell branding={ctx.branding} nav={ctx.nav} clientName={ctx.clientName}>
      <div className="space-y-4">
        <Link
          href="/portal/content"
          className="text-muted-foreground hover:text-foreground inline-flex min-h-8 items-center gap-1 text-sm font-medium"
        >
          <ChevronLeft aria-hidden className="size-4" />
          Back to the calendar
        </Link>
        <PortalDocumentView
          key={document.version.id}
          document={document}
          timeZone={timeZone}
          canAct={ctx.canAct('content')}
        />
      </div>
    </PortalShell>
  );
}

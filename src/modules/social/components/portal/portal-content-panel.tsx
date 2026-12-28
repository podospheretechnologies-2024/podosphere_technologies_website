import { PortalCalendar } from '@/modules/social/components/portal/calendar/portal-calendar';
import { PortalDocuments } from '@/modules/social/components/portal/documents/portal-documents';
import { PortalRequestPostForm } from '@/modules/social/components/portal/portal-request-post-form';
import type { PortalSession } from '@/modules/social/server/approvals/approval.service';
import { portalDocumentService } from '@/modules/social/server/documents/portal-document.service';
import { portalContentService } from '@/modules/social/server/portal/portal-content.service';

export async function PortalContentPanel({
  session,
  month,
  showWaiting = false,
  canAct = true,
  requestsHref,
}: {
  session: PortalSession;
  month?: string;
  /** From a reminder: open on the posts that wait for the client. */
  showWaiting?: boolean;
  /** False when the agency set this tab to "View only": no approve / note buttons. */
  canAct?: boolean;
  /** The Requests tab, when the agency has opened it for this client. */
  requestsHref?: string;
}) {
  const [initial, documents] = await Promise.all([
    portalContentService.get(session, month, showWaiting),
    portalDocumentService.list(session),
  ]);

  return (
    <div className="space-y-8">
      <div>
        <h2 className="text-2xl font-bold">Calendar</h2>
        <p className="text-muted-foreground mt-1">
          {canAct
            ? 'See what is planned, approve posts or ask for a change. Tap a post to open it.'
            : 'See what is planned and what is already live. Tap a post to open it.'}
        </p>
      </div>

      <PortalDocuments documents={documents} timeZone={initial.timeZone} />

      <PortalCalendar
        initial={initial}
        waitingDocuments={documents.filter(({ state }) => state === 'needs_you').length}
        canAct={canAct}
        showWaiting={showWaiting}
      />

      {canAct ? <PortalRequestPostForm today={initial.today} requestsHref={requestsHref} /> : null}
    </div>
  );
}

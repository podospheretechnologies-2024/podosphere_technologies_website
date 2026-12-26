'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Modal } from '@/shared/components/ui/modal';

interface Recipients {
  clientName: string;
  periodLabel: string;
  emails: string[];
  whatsapp: string | null;
}

export interface SentReport {
  message: string;
}

async function call<T>(url: string, method: 'GET' | 'POST', fallback: string): Promise<T> {
  const response = await fetch(url, { method });
  const payload = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(payload.error || fallback);
  return payload;
}

/** Confirm step: names the client and every address before anything is sent. */
export function SendReportDialog({
  reportId,
  title,
  onClose,
  onSent,
}: {
  reportId: string;
  title: string;
  onClose: () => void;
  onSent: (result: SentReport) => void;
}) {
  const [recipients, setRecipients] = useState<Recipients | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    call<Recipients>(
      `/api/social/reports/${reportId}/send`,
      'GET',
      'Could not load who this report goes to'
    )
      .then((data) => active && setRecipients(data))
      .catch((err: Error) => active && setError(err.message));
    return () => {
      active = false;
    };
  }, [reportId]);

  async function send() {
    if (!recipients) return;
    setBusy(true);
    setError(null);
    try {
      const sent = await call<{ emails: string[]; whatsapp: string | null }>(
        `/api/social/reports/${reportId}/send`,
        'POST',
        'Could not send the report'
      );
      const whatsapp = sent.whatsapp
        ? ` and on WhatsApp to +${sent.whatsapp}`
        : recipients.whatsapp
          ? '. The WhatsApp message did not go out'
          : '';
      onSent({
        message: `Sent to ${recipients.clientName}: ${sent.emails.join(', ')}${whatsapp}.`,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send the report');
      setBusy(false);
    }
  }

  return (
    <Modal open title="Send this report to the client?" description={title} onClose={onClose}>
      <div className="space-y-4 text-sm">
        {!recipients && !error && <p className="text-muted-foreground">Loading…</p>}
        {recipients && (
          <>
            <p>
              <strong>{recipients.clientName}</strong> · {recipients.periodLabel}
            </p>
            {recipients.emails.length > 0 ? (
              <div>
                <p className="text-muted-foreground mb-1">It goes to:</p>
                <ul className="list-disc space-y-1 pl-5">
                  {recipients.emails.map((email) => (
                    <li key={email}>{email}</li>
                  ))}
                  {recipients.whatsapp && <li>WhatsApp +{recipients.whatsapp}</li>}
                </ul>
                <p className="text-muted-foreground mt-3">
                  It also shows in their client portal. This can&apos;t be undone.
                </p>
              </div>
            ) : (
              <p className="text-danger">
                This client has no approver email. Add an approver for the client first.
              </p>
            )}
          </>
        )}
        {error && (
          <p className="text-danger" role="alert">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            onClick={() => void send()}
            disabled={busy || !recipients || recipients.emails.length === 0}
          >
            {busy ? 'Sending…' : 'Send now'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

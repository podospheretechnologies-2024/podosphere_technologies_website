'use client';

import { useEffect, useState } from 'react';
import { SegmentedControl } from '@/shared/components/ui/segmented-control';
import { apiFetch } from '@/shared/lib/fetcher';
import { formatDayTime, timeZoneLabel } from '@/modules/social/lib/portal-calendar';
import type { ApprovalReminderSettings } from '@/modules/social/types/client';

const PROBLEMS = {
  no_login: 'This client has no active portal login, so no reminder can go out.',
  cannot_approve:
    'The client cannot approve yet, so no reminder goes out: set the Calendar tab above to "Can act".',
  no_channel: 'Email is not set up and the Chat tab is off, so there is no way to remind them.',
} as const;

function channels(email: boolean, chat: boolean): string {
  return [email && 'email', chat && 'chat'].filter(Boolean).join(' and ');
}

/** "Last reminder: Sat 26 Dec, 10:05 am, by email and chat" */
export function lastReminderText({ last, timeZone }: ApprovalReminderSettings): string {
  if (!last) return 'No reminder has gone out yet.';
  const when = formatDayTime(timeZone, last.at);
  if (last.status === 'failed') return `The last reminder, ${when}, could not be sent.`;
  if (last.status === 'pending') {
    return `The last reminder, ${when}, was interrupted. Part of it may have gone out.`;
  }
  return `Last reminder: ${when}, by ${channels(last.emails > 0, last.chat)}`;
}

/** When the next one goes out. The job looks once an hour. */
export function nextReminderText(settings: ApprovalReminderSettings): string {
  const { enabled, waiting, nextAt, timeZone } = settings;
  if (waiting === 0) return 'Nothing waits for this client now, so nothing goes out.';
  if (!nextAt) {
    return 'The client was reminded 3 times of what waits now. The next reminder is for a new or changed post.';
  }
  // Due at 6:45 pm can mean the next morning: a check after 7 pm sends nothing.
  const when = `at the first hourly check (10 am to 7 pm) after ${formatDayTime(timeZone, nextAt)}`;
  return enabled
    ? `Next reminder: ${when}, if posts still wait then.`
    : `Turned on now, the first reminder would go out ${when}.`;
}

function ReminderPreview({ settings }: { settings: ApprovalReminderSettings }) {
  const { preview, email, chat } = settings;
  return (
    <div className="space-y-3 p-3">
      <p className="text-sm font-medium">
        What the client reads{preview.example ? ' (example, with made-up posts)' : ''}
      </p>
      {email ? (
        <div className="border-border space-y-2 rounded-lg border p-3 text-sm">
          <p className="text-muted-foreground text-xs break-words">
            Email to {preview.to.join(', ')}
          </p>
          <p className="font-medium">{preview.subject}</p>
          <p className="break-words whitespace-pre-wrap">{preview.body}</p>
          {preview.signInNote ? (
            <p>
              {preview.signInNote}{' '}
              <span className="text-muted-foreground text-xs">
                (only for a login without a password)
              </span>
            </p>
          ) : null}
          <p className="text-muted-foreground text-xs">Button: {preview.button}</p>
        </div>
      ) : (
        <p className="text-muted-foreground text-xs">No email: email is not set up.</p>
      )}
      {chat ? (
        <div className="border-border space-y-2 rounded-lg border p-3 text-sm">
          <p className="text-muted-foreground text-xs">Chat tab, from {preview.chatSender}</p>
          <p className="break-words whitespace-pre-wrap">{preview.chat}</p>
        </div>
      ) : (
        <p className="text-muted-foreground text-xs">
          No line in the chat: the Chat tab of this client is off.
        </p>
      )}
    </div>
  );
}

/** Owner / admin switch: remind this client by email and chat while posts wait for them. */
export function ApprovalReminderControl({
  clientId,
  clientName,
}: {
  clientId: string;
  clientName: string;
}) {
  const url = `/api/social/clients/${clientId}/approval-reminders`;
  const [settings, setSettings] = useState<ApprovalReminderSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    apiFetch<ApprovalReminderSettings>(url)
      .then((loaded) => {
        if (!cancelled) setSettings(loaded);
      })
      // Members without the owner or admin role do not get this switch.
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [url]);

  if (!settings) return null;
  const problem = settings.problem ? PROBLEMS[settings.problem] : null;

  async function change(enabled: boolean) {
    if (!settings || enabled === settings.enabled) return;
    if (
      enabled &&
      !window.confirm(
        `Turn on automatic approval reminders for ${clientName}? The app then writes to the client by itself. ${problem ?? nextReminderText(settings)}`
      )
    ) {
      return;
    }
    setSaving(true);
    setError(null);
    try {
      setSettings(
        await apiFetch<ApprovalReminderSettings>(url, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ enabled }),
        })
      );
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not save the reminder setting.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="space-y-3">
      <div>
        <h2 className="font-medium">Approval reminder by email and chat</h2>
        <p className="text-muted-foreground text-sm">
          A polite reminder with a link to the calendar while posts wait for this client. WhatsApp
          has its own switch below.
        </p>
      </div>
      <div className="border-border bg-surface divide-border divide-y rounded-xl border">
        <div className="flex flex-wrap items-center justify-between gap-3 p-3">
          <div className="max-w-2xl space-y-1">
            <p className="text-sm font-medium">Remind the client of waiting posts</p>
            <p className="text-muted-foreground text-xs">
              When a post has waited a day, or is planned within a day. Between 10 am and 7 pm (
              {timeZoneLabel(settings.timeZone)}), once a day at most, and at most 3 times for the
              same posts.
            </p>
            {problem ? (
              <p className="text-danger text-xs">{problem}</p>
            ) : (
              <p className="text-xs">{nextReminderText(settings)}</p>
            )}
            <p className="text-muted-foreground text-xs">{lastReminderText(settings)}</p>
            {error ? (
              <p role="alert" className="text-danger text-xs">
                {error}
              </p>
            ) : null}
          </div>
          <SegmentedControl
            label="Approval reminder by email and chat"
            options={[
              { value: 'off', label: 'Off' },
              { value: 'on', label: 'On' },
            ]}
            value={settings.enabled ? 'on' : 'off'}
            disabled={saving}
            onChange={(next) => void change(next === 'on')}
          />
        </div>
        <ReminderPreview settings={settings} />
      </div>
    </section>
  );
}

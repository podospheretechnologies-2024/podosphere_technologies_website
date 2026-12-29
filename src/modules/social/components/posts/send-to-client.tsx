'use client';

import dayjs from 'dayjs';
import { Send } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Modal } from '@/shared/components/ui/modal';
import { SEND_TO_CLIENT_MAX } from '../../config/posts';
import { useCalendarPosts } from '../../hooks/use-posts';
import { revalidatePosts, sendPostsToClient } from '../../lib/posts.client';
import { draftsToSend } from '../../lib/send-to-client';
import type { SendManyResponse, SendManyResult } from '../../types/post';

function posts(count: number): string {
  return `${count} post${count === 1 ? '' : 's'}`;
}

interface SendToClientBarProps {
  client: { id: string; name: string };
  /** Post groups ticked in the list. */
  picked: string[];
  onClearPicked: () => void;
}

/** Ticked posts, or a whole month, go to the client in one go. Always through a confirm step. */
export function SendToClientBar({ client, picked, onClearPicked }: SendToClientBarProps) {
  const [offset, setOffset] = useState(0);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState<{ check: SendManyResponse; left: number } | null>(null);

  const months = [0, 1, 2].map((ahead) => dayjs().startOf('month').add(ahead, 'month'));
  const month = months[offset];
  const { data } = useCalendarPosts({ start: month, end: month.add(1, 'month') });
  const { ready, open } = draftsToSend(data ?? [], client.id);

  /** Nothing is sent here: the server says which posts can go, and the window shows it. */
  async function ask(groups: string[]) {
    setError(null);
    setChecking(true);
    try {
      const batch = groups.slice(0, SEND_TO_CLIENT_MAX);
      const check = await sendPostsToClient(client.id, batch, false);
      setAsking({ check, left: groups.length - batch.length });
    } catch (checkError) {
      setError(checkError instanceof Error ? checkError.message : 'Could not check the posts');
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="border-border bg-surface space-y-2 rounded-xl border p-3">
      <div className="flex flex-wrap items-center gap-2">
        {picked.length > 0 ? (
          <>
            <Button size="sm" disabled={checking} onClick={() => void ask(picked)}>
              <Send className="size-3.5" />
              {checking ? 'Checking…' : `Send ${posts(picked.length)} to the client`}
            </Button>
            <Button size="sm" variant="ghost" disabled={checking} onClick={onClearPicked}>
              Clear
            </Button>
          </>
        ) : (
          <>
            <select
              aria-label="Month to send"
              value={offset}
              disabled={checking}
              onChange={(event) => setOffset(Number(event.target.value))}
              className="border-border bg-surface h-8 rounded-lg border px-2 text-sm"
            >
              {months.map((value, index) => (
                <option key={value.format('YYYY-MM')} value={index}>
                  {value.format('MMMM YYYY')}
                </option>
              ))}
            </select>
            <Button
              size="sm"
              variant="secondary"
              className="h-auto min-h-8 py-1"
              disabled={checking || ready.length + open.length === 0}
              onClick={() => void ask([...ready, ...open])}
            >
              <Send className="size-3.5 shrink-0" />
              {checking ? 'Checking…' : `Send this month to the client (${ready.length} ready)`}
            </Button>
            <span className="text-muted-foreground text-xs">Or tick posts in the list.</span>
          </>
        )}
      </div>
      {error && (
        <p role="alert" className="text-danger text-sm">
          {error}
        </p>
      )}
      {asking && (
        <SendToClientDialog
          clientId={client.id}
          check={asking.check}
          left={asking.left}
          onSent={onClearPicked}
          onClose={() => setAsking(null)}
        />
      )}
    </div>
  );
}

/** Says what goes and what is left out, and sends only after a press. */
export function SendToClientDialog({
  clientId,
  check,
  left,
  onSent,
  onClose,
}: {
  clientId: string;
  check: SendManyResponse;
  /** Picked posts that are not in this batch, because it was full. */
  left: number;
  onSent: () => void;
  onClose: () => void;
}) {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<SendManyResult[] | null>(null);
  const going = check.results.filter((result) => result.ok);
  const leftOut = check.results.filter((result) => !result.ok);

  async function send() {
    setError(null);
    setSending(true);
    try {
      const answer = await sendPostsToClient(
        clientId,
        going.map((result) => result.group),
        true
      );
      setSent(answer.results);
      onSent();
      await revalidatePosts();
    } catch (sendError) {
      setError(sendError instanceof Error ? sendError.message : 'Could not send the posts');
    } finally {
      setSending(false);
    }
  }

  return (
    <Modal open title={sent ? 'Sent to the client' : 'Send to the client?'} onClose={onClose}>
      <SendToClientSummary
        clientName={check.clientName}
        whatsapp={check.whatsapp}
        going={sent ? sent.filter((result) => result.ok) : going}
        leftOut={sent ? [...sent.filter((result) => !result.ok), ...leftOut] : leftOut}
        left={left}
        sent={sent !== null}
      />
      {error && (
        <p role="alert" className="text-danger mt-3 text-sm">
          {error}
        </p>
      )}
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        {sent ? (
          <Button onClick={onClose}>Done</Button>
        ) : (
          <>
            <Button variant="ghost" disabled={sending} onClick={onClose}>
              Cancel
            </Button>
            {going.length > 0 && (
              <Button disabled={sending} onClick={() => void send()}>
                {sending ? 'Sending…' : `Send ${posts(going.length)} to ${check.clientName}`}
              </Button>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

const WHATSAPP_NOTE = {
  now: 'WhatsApp alerts are on for this client, so one WhatsApp message goes too.',
  later:
    'WhatsApp alerts are on for this client, so one WhatsApp message goes too, but later: at most one a day, between 10 am and 7 pm.',
};

export function SendToClientSummary({
  clientName,
  whatsapp,
  going,
  leftOut,
  left,
  sent,
}: {
  clientName: string;
  whatsapp: SendManyResponse['whatsapp'];
  going: SendManyResult[];
  leftOut: SendManyResult[];
  left: number;
  sent: boolean;
}) {
  const first = sent
    ? `${posts(going.length)} went to ${clientName} for approval.`
    : going.length === 0
      ? `No post can go to ${clientName} yet.`
      : `${posts(going.length)} ${going.length === 1 ? 'goes' : 'go'} to ${clientName} for approval. The client gets one email${going.length === 1 ? '' : ' for all of them'}.`;
  return (
    <div className="space-y-4 text-sm">
      <p role="status" className="font-medium">
        {first}
      </p>
      {whatsapp && !sent && going.length > 0 && <p>{WHATSAPP_NOTE[whatsapp]}</p>}
      {going.length > 0 && (
        <ul className="border-border max-h-48 list-disc space-y-1 overflow-y-auto rounded-lg border py-2 pr-3 pl-7">
          {going.map((result) => (
            <li key={result.group} className="break-words">
              {result.name}
            </li>
          ))}
        </ul>
      )}
      {leftOut.length > 0 && (
        <div className="space-y-1.5">
          <p className="font-medium">Left out ({leftOut.length})</p>
          <ul className="max-h-48 space-y-2 overflow-y-auto">
            {leftOut.map((result) => (
              <li key={result.group} className="break-words">
                {result.name}
                <span className="text-muted-foreground block text-xs">{result.error}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {left > 0 && (
        <p className="text-muted-foreground text-xs">
          At most {SEND_TO_CLIENT_MAX} posts go at once. {left} more can go in the next round.
        </p>
      )}
    </div>
  );
}

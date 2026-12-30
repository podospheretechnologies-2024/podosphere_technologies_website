'use client';

import { AlertTriangle, CircleCheck, CircleHelp, Info } from 'lucide-react';
import { useState } from 'react';
import useSWR from 'swr';
import { Button } from '@/shared/components/ui/button';
import { Card } from '@/shared/components/ui/card';
import { cn } from '@/shared/lib/cn';
import { fetcher } from '@/shared/lib/fetcher';
import { useClientScopeKey } from '../../hooks/use-client-scope';
import {
  CALL_SETTINGS_ROUTE,
  checkCallNumber,
  saveCallSettings,
  switchCallingAtMeta,
} from '../../lib/calls/calls.client';
import { errorText } from '../../lib/inbox.client';
import type { CallCheck, CallCheckLine, CallNumberItem } from '../../types/whatsapp-calls';
import { ErrorLine } from '../inbox/inbox-fields';
import { useWorkspaceRole } from '../shell/workspace-role-context';

/** WhatsApp → Calls: for owners and admins, one client at a time. */
export function CallsCard() {
  const { canManageCampaigns } = useWorkspaceRole();
  const scopeKey = useClientScopeKey();
  const hasClient = scopeKey !== 'all' && scopeKey !== 'unassigned';
  const { data: numbers, mutate } = useSWR<CallNumberItem[], Error>(
    canManageCampaigns && hasClient ? [CALL_SETTINGS_ROUTE, scopeKey] : null,
    ([url]: [string]) => fetcher(url)
  );
  if (!numbers || numbers.length === 0) return null;
  return (
    <Card className="space-y-5">
      <div>
        <h2 className="text-base font-semibold">Calls</h2>
        <p className="text-muted-foreground text-sm">
          Customers call the WhatsApp number, and the call rings here in the browser: first for the
          person who has the chat, then for owners and admins. Calls that customers make are free.
        </p>
      </div>
      {numbers.map((number) => (
        <NumberCalls
          key={number.id}
          clientId={scopeKey}
          number={number}
          onSaved={async (saved) => void (await mutate(saved, { revalidate: false }))}
        />
      ))}
    </Card>
  );
}

type Busy = 'save' | 'check' | 'meta' | null;

function NumberCalls({
  clientId,
  number,
  onSaved,
}: {
  clientId: string;
  number: CallNumberItem;
  onSaved: (numbers: CallNumberItem[]) => Promise<void>;
}) {
  const [check, setCheck] = useState<CallCheck | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const name = [number.displayPhone, number.businessName].filter(Boolean).join(' · ');

  async function run(what: Busy, work: () => Promise<void>) {
    setBusy(what);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(errorText(err, 'That did not work. Try again.'));
    } finally {
      setBusy(null);
    }
  }

  const save = (enabled: boolean) =>
    run('save', async () => {
      await onSaved(await saveCallSettings(clientId, number.id, enabled));
      // It said something about the switch as it was.
      if (check) setCheck(await checkCallNumber(clientId, number.id));
    });

  function switchMeta(on: boolean) {
    const question = on
      ? `Turn calling on at Meta for ${name}? Everyone who has a chat with this number then sees a call button.`
      : `Turn calling off at Meta for ${name}? Customers then see no call button any more.`;
    if (!window.confirm(question)) return;
    void run('meta', async () => setCheck(await switchCallingAtMeta(clientId, number.id, on)));
  }

  return (
    <div className="border-border space-y-4 rounded-lg border p-4">
      <p className="text-sm font-semibold">{name || 'WhatsApp number'}</p>
      {number.viaCrm ? (
        <p className="text-muted-foreground text-sm">
          This number is linked with RockitCRM, which has its connection to WhatsApp. Calls can’t be
          taken here.
        </p>
      ) : (
        <>
          <label className="flex items-start gap-3 text-sm">
            <input
              type="checkbox"
              role="switch"
              checked={number.enabled}
              disabled={busy !== null}
              onChange={(event) => void save(event.target.checked)}
              className="accent-primary mt-0.5 size-4 shrink-0"
            />
            <span>
              <span className="font-medium">Take calls here</span>
              <span className="text-muted-foreground block text-xs">
                Pages of the team that are open now ring after a reload. Switching this off does not
                hide the call button that customers see: turn calling off at Meta too.
              </span>
            </span>
          </label>
          {check && <CheckList lines={check.lines} />}
          {error && <ErrorLine>{error}</ErrorLine>}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              disabled={busy !== null}
              onClick={() =>
                void run('check', async () => setCheck(await checkCallNumber(clientId, number.id)))
              }
            >
              {busy === 'check' ? 'Asking Meta…' : 'Check the number'}
            </Button>
            {check?.onAtMeta === false && (
              <Button
                disabled={busy !== null || !number.enabled}
                title={number.enabled ? undefined : 'Switch on “Take calls here” first'}
                onClick={() => switchMeta(true)}
              >
                Turn calling on at Meta
              </Button>
            )}
            {check?.onAtMeta && (
              <Button
                variant="danger-ghost"
                disabled={busy !== null}
                onClick={() => switchMeta(false)}
              >
                Turn calling off at Meta
              </Button>
            )}
            <p role="status" className="text-muted-foreground text-sm">
              {busy === 'meta' && 'Telling Meta…'}
              {check?.ready && !busy && 'Ready: this number takes calls here.'}
            </p>
          </div>
        </>
      )}
    </div>
  );
}

const LOOK = {
  ok: { Icon: CircleCheck, tone: 'text-success', label: 'Fine' },
  problem: { Icon: AlertTriangle, tone: 'text-warning', label: 'To do' },
  unknown: { Icon: CircleHelp, tone: 'text-muted-foreground', label: 'Not known' },
  info: { Icon: Info, tone: 'text-muted-foreground', label: 'Note' },
} as const;

export function CheckList({ lines }: { lines: CallCheckLine[] }) {
  return (
    <ul className="space-y-2 text-sm">
      {lines.map(({ state, text }) => {
        const { Icon, tone, label } = LOOK[state];
        return (
          <li key={text} className="flex items-start gap-2">
            <Icon className={cn('mt-0.5 size-4 shrink-0', tone)} aria-hidden />
            <span>
              <span className="sr-only">{label}: </span>
              {text}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

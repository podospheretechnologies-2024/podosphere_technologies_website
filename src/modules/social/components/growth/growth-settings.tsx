'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Input, inputClass } from '@/shared/components/ui/input';
import { NumberField } from '@/shared/components/ui/number-field';
import { cn } from '@/shared/lib/cn';
import { SHOPIFY_PASTE_SCOPES, SHOPIFY_SCOPE_STRING } from '@/modules/social/config/shopify-scopes';
import { errorText, growthCall, useGrowth, type GrowthSettings, type ShopifyStore } from './growth-api';
import { ErrorLine, Field, Panel, Pill, textareaClass } from './growth-ui';
import { Ga4Panel } from './growth-ga4';
import { ContentSheetPanel } from './growth-content-sheet';

export function SettingsTab({ canReview, onChange }: { canReview: boolean; onChange: () => void }) {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <ShopifyPanel canReview={canReview} onChange={onChange} />
      <GoalsPanel canReview={canReview} onChange={onChange} />
      <Ga4Panel canReview={canReview} onChange={onChange} />
      <ContentSheetPanel canReview={canReview} />
    </div>
  );
}

function ShopifyPanel({ canReview, onChange }: { canReview: boolean; onChange: () => void }) {
  const { data: store, mutate } = useGrowth<ShopifyStore>('/shopify');
  const [mode, setMode] = useState<'oauth' | 'client' | 'token'>('oauth');
  const redirectNote = useShopifyRedirectNote();
  const [shopDomain, setShopDomain] = useState('');
  const [accessToken, setAccessToken] = useState('');
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [showGuide, setShowGuide] = useState(false);

  async function run(label: string, fn: () => Promise<unknown>) {
    setBusy(label);
    setError(null);
    try {
      await fn();
      await mutate();
      onChange();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  }

  const connected = store?.connected;
  // Access the dashboard does not read is not asked for, so it is only listed when it was granted.
  const checks = (store?.accessChecks ?? []).filter((c) => c.inUse || c.ok);
  const missingLive = checks.filter((c) => c.group === 'core' && !c.ok);
  const missingOther = checks.filter((c) => c.group !== 'core' && !c.ok);

  const form = (
    <div className="flex flex-col gap-3">
      <div className="flex gap-1">
        {(
          [
            ['oauth', 'Connect with Shopify'],
            ['client', 'Client ID + secret'],
            ['token', 'Admin API access token'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            aria-pressed={mode === id}
            onClick={() => setMode(id)}
            className={cn('rounded-full px-3 py-1 text-xs', mode === id ? 'bg-primary text-primary-foreground' : 'border-border border')}
          >
            {label}
          </button>
        ))}
      </div>
      {mode === 'oauth' && (
        <p className="text-muted-foreground text-xs">
          Use this for a client&apos;s store when the app was made in your agency&apos;s Shopify account and installed with an install link. You approve once on
          Shopify&apos;s page and come back here.
        </p>
      )}
      {mode === 'client' && (
        <p className="text-muted-foreground text-xs">
          Works only when the app was made inside the store&apos;s own Shopify account. Otherwise use Connect with Shopify.
        </p>
      )}
      {mode === 'token' && (
        <p className="text-xs text-amber-700 dark:text-amber-400">
          Live order events need Client ID + secret. Use that mode for WhatsApp order flows; a pasted token only covers sales sync.
        </p>
      )}
      <Field label="Store address (myshopify.com)">
        {/* Browsers treat a text field before a password field as a login form and autofill the
            dashboard email + password here. Unique names + new-password stop that. */}
        <Input
          name="shopify-store-domain"
          autoComplete="off"
          spellCheck={false}
          data-1p-ignore
          data-lpignore="true"
          value={shopDomain}
          onChange={(e) => setShopDomain(e.target.value)}
          placeholder="siyara-beauty.myshopify.com"
        />
      </Field>
      {mode === 'token' ? (
        <Field label="Admin API access token (starts with shpat_)">
          <Input
            type="password"
            name="shopify-admin-token"
            autoComplete="new-password"
            data-1p-ignore
            data-lpignore="true"
            value={accessToken}
            onChange={(e) => setAccessToken(e.target.value)}
            placeholder="shpat_…"
          />
        </Field>
      ) : (
        <>
          <Field label="Client ID">
            <Input name="shopify-client-id" value={clientId} onChange={(e) => setClientId(e.target.value)} autoComplete="off" data-1p-ignore data-lpignore="true" />
          </Field>
          <Field label="Client secret">
            <Input
              type="password"
              name="shopify-client-secret"
              autoComplete="new-password"
              data-1p-ignore
              data-lpignore="true"
              value={clientSecret}
              onChange={(e) => setClientSecret(e.target.value)}
            />
          </Field>
        </>
      )}
      {mode === 'oauth' && <RedirectUrlBox />}
      <ScopeListBox />
      <Button
        disabled={Boolean(busy) || !shopDomain || (mode === 'token' ? !accessToken : !clientId || !clientSecret)}
        onClick={() =>
          run('connect', async () => {
            if (mode === 'oauth') {
              const { url } = await growthCall<{ url: string }>('/shopify/oauth/start', 'POST', { shopDomain, clientId, clientSecret });
              window.location.assign(url);
              return;
            }
            await growthCall('/shopify', 'POST', mode === 'token' ? { shopDomain, accessToken } : { shopDomain, clientId, clientSecret });
            setAccessToken('');
            setClientSecret('');
            setShowForm(false);
          })
        }
      >
        {busy === 'connect' ? (mode === 'oauth' ? 'Opening Shopify…' : 'Checking the store…') : mode === 'oauth' ? 'Connect with Shopify' : 'Connect'}
      </Button>
    </div>
  );

  return (
    <Panel
      title={store?.shopName ? `Shopify store · ${store.shopName}` : 'Shopify store'}
      action={
        <Button size="sm" variant="secondary" onClick={() => setShowGuide((v) => !v)}>
          {showGuide ? 'Hide guide' : 'Open the guide'}
        </Button>
      }
    >
      {showGuide && <ShopifySetupGuide />}
      {!store && <p className="text-muted-foreground text-sm">Loading…</p>}

      {store && !connected && canReview && (
        <div className="flex flex-col gap-3 text-sm">
          <Step label="Step 1" title="Create the app in Shopify">
            <p className="text-muted-foreground text-xs">
              Open the guide above. In short: one app per store, paste the permissions and the address below, switch on protected customer data, add the server to the IP
              allowlist, then install it on the store.
            </p>
          </Step>
          <Step label="Step 2" title="Paste the app details">
            {form}
          </Step>
        </div>
      )}

      {store && connected && (
        <div className="flex flex-col gap-4 text-sm">
          <div className="flex flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <Pill tone={store.status === 'error' ? 'bad' : 'good'}>{store.status === 'error' ? 'Error' : 'Connected'}</Pill>
              <span className="text-muted-foreground text-xs">{store.shopDomain}</span>
            </div>
            <p className="text-muted-foreground text-xs">
              {store.currency} · {store.timeZone} ·{' '}
              {store.authMode === 'client_credentials' ? 'client credentials' : store.authMode === 'oauth' ? 'Shopify approval' : 'access token'} · last sync{' '}
              {store.lastSyncedAt ? new Date(store.lastSyncedAt).toLocaleString('en-IN') : 'not yet'}
            </p>
            {store.lastError && <p className="text-danger text-xs">{store.lastError}</p>}
          </div>

          <Step label="Step 3" title="Access">
            {ACCESS_GROUPS.map(({ group, title }) => {
              const rows = checks.filter((row) => row.group === group);
              if (!rows.length) return null;
              return (
                <div key={group} className="flex flex-col gap-1">
                  <p className="text-muted-foreground text-xs">{title}</p>
                  <ul className="grid gap-1 sm:grid-cols-2">
                    {rows.map((row) => (
                      <li key={row.key} className="flex flex-wrap items-center gap-x-2 text-xs">
                        <span className={row.ok ? 'text-success' : group === 'core' ? 'text-danger' : 'text-amber-700 dark:text-amber-400'}>
                          <span aria-hidden>{row.ok ? '✓' : '✗'}</span>
                          <span className="sr-only">{row.ok ? 'Granted' : 'Missing'}</span>
                        </span>
                        <span>{row.label}</span>
                        {!row.ok && <span className="text-muted-foreground break-all">({row.missing.join(', ')})</span>}
                        {row.ok && !row.inUse && <span className="text-muted-foreground">(not used)</span>}
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
            {missingLive.length > 0 && (
              <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">
                {missingLive.map((r) => r.label).join(', ')} missing: add {missingLive.flatMap((r) => r.missing).join(', ')} in Shopify, then Re-check.
              </p>
            )}
            {missingLive.length === 0 && missingOther.length > 0 && (
              <p className="text-muted-foreground mt-1 text-xs">
                Live events can run. For all numbers and blogs, add the missing permissions to the app in Shopify, approve the update on the store, then Re-check.
              </p>
            )}
            {missingOther.length > 0 && <ScopeListBox />}
            {canReview && (
              <Button size="sm" variant="secondary" className="mt-2" disabled={Boolean(busy)} onClick={() => run('recheck', () => growthCall('/shopify/recheck', 'POST'))}>
                {busy === 'recheck' ? 'Checking…' : 'Re-check'}
              </Button>
            )}
          </Step>

          <Step label="Step 4" title="Live events">
            <WebhookHealthLine store={store} />
            {store.orderFlowsPaused && (
              <p className="text-xs text-amber-700 dark:text-amber-400">
                WhatsApp order flows are paused
                {store.orderFlowsPausedReason ? `: ${store.orderFlowsPausedReason}` : ''}. Fix delivery, then resume from WhatsApp.
              </p>
            )}
            {!store.canEnableLiveEvents && !store.webhooksEnabled && (
              <p className="text-muted-foreground text-xs">
                {!store.hasClientSecret
                  ? 'Reconnect with Connect with Shopify or Client ID + secret to turn on live events.'
                  : 'Fix the missing access above, then turn on live events.'}
              </p>
            )}
            <p className="text-muted-foreground text-xs">
              WhatsApp Order flows need live events so Shopify can push new orders, shipping, and abandoned checkouts.
            </p>
            {canReview && (
              <div className="mt-2 flex flex-wrap gap-2">
                {!store.webhooksEnabled ? (
                  <Button
                    size="sm"
                    disabled={Boolean(busy) || !store.canEnableLiveEvents}
                    onClick={() => run('webhooks', () => growthCall('/shopify/webhooks/enable', 'POST'))}
                  >
                    {busy === 'webhooks' ? 'Turning on…' : 'Turn on live events'}
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={Boolean(busy)}
                    onClick={() => {
                      if (window.confirm('Turn off live events for this store? Order WhatsApp flows will stop receiving Shopify updates.')) {
                        void run('webhooks-off', () => growthCall('/shopify/webhooks/disable', 'POST'));
                      }
                    }}
                  >
                    {busy === 'webhooks-off' ? 'Turning off…' : 'Turn off live events'}
                  </Button>
                )}
              </div>
            )}
          </Step>

          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={Boolean(busy)} onClick={() => run('sync', () => growthCall('/shopify/sync', 'POST'))}>
              {busy === 'sync' ? 'Syncing 60 days…' : 'Sync now'}
            </Button>
            {canReview && (
              <>
                <Button size="sm" variant="secondary" onClick={() => setShowForm((v) => !v)}>
                  {showForm ? 'Hide reconnect' : 'Reconnect'}
                </Button>
                <Button
                  size="sm"
                  variant="danger-ghost"
                  onClick={() => {
                    if (window.confirm('Disconnect this store? Live events turn off; synced numbers stay.')) {
                      void run('disconnect', () => growthCall('/shopify', 'DELETE'));
                    }
                  }}
                >
                  Disconnect
                </Button>
              </>
            )}
          </div>
          {canReview && showForm && form}
        </div>
      )}

      {redirectNote && <p className={cn('text-sm', redirectNote.ok ? 'text-success' : 'text-danger')}>{redirectNote.text}</p>}
      {store && !connected && !canReview && <p className="text-muted-foreground text-sm">Ask an owner or admin to connect this client&apos;s store.</p>}
      <ErrorLine error={error} />
    </Panel>
  );
}

/** Message our Shopify callback left in the URL (?shopify=connected or ?shopifyError=…), read once after mount. */
function useShopifyRedirectNote(): { ok: boolean; text: string } | null {
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const error = params.get('shopifyError');
    const connected = params.get('shopify') === 'connected';
    if (!error && !connected) return;
    setNote(error ? { ok: false, text: error } : { ok: true, text: 'Shopify store connected. The first sync has started.' });
    ['shopify', 'shopifyError', 'tab'].forEach((key) => params.delete(key));
    const query = params.toString();
    window.history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
  }, []);
  return note;
}

/** The address Shopify sends the owner back to. It must be on the app version or Shopify refuses. */
function RedirectUrlBox() {
  const [url, setUrl] = useState('');
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    setUrl(`${window.location.origin}/api/social/growth/shopify/oauth/callback`);
  }, []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="border-border flex flex-col gap-2 rounded-lg border p-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-medium">Do this once in the Shopify app first</p>
        <Button size="sm" variant="secondary" onClick={copy} disabled={!url}>
          {copied ? 'Copied' : 'Copy address'}
        </Button>
      </div>
      <code className="text-muted-foreground text-[11px] break-all select-all">{url}</code>
      <p className="text-muted-foreground text-xs">
        In the Shopify Dev Dashboard open the app → Versions → New version, paste this address in &quot;Allowed redirection URL(s)&quot;, and release the version.
      </p>
    </div>
  );
}

const ACCESS_GROUPS = [
  { group: 'core', title: 'Needed for live events and WhatsApp order flows' },
  { group: 'growth', title: 'Growth numbers and blogs' },
  { group: 'extra', title: 'Also granted, not used here' },
] as const;

/** The full permission list with a copy button, for pasting into the Shopify app. */
function ScopeListBox() {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(SHOPIFY_SCOPE_STRING);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="border-border flex flex-col gap-2 rounded-lg border p-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-medium">Permissions to paste in the Shopify app ({SHOPIFY_PASTE_SCOPES.length})</p>
        <Button size="sm" variant="secondary" onClick={copy}>
          {copied ? 'Copied' : 'Copy list'}
        </Button>
      </div>
      <code className="text-muted-foreground text-[11px] break-all select-all">{SHOPIFY_SCOPE_STRING}</code>
      <p className="text-muted-foreground text-xs">
        All read-only except publishing blogs. Also switch on protected customer data (name, email, phone, address) in the app&apos;s Settings → Access requests, or visitors
        and phone numbers stay blank.
      </p>
    </div>
  );
}

function Step({ label, title, children }: { label: string; title: string; children: ReactNode }) {
  return (
    <div className="border-border flex flex-col gap-2 border-t pt-3 first:border-t-0 first:pt-0">
      <p className="text-xs font-medium">
        <span className="text-muted-foreground">{label}</span> · {title}
      </p>
      {children}
    </div>
  );
}

function WebhookHealthLine({ store }: { store: ShopifyStore }) {
  if (!store.webhooksEnabled) {
    return <p className="text-muted-foreground text-xs">Live events are off.</p>;
  }
  if (store.webhookHealth === 'never' || !store.lastWebhookAt) {
    return (
      <p className="text-xs text-amber-700 dark:text-amber-400">
        Waiting for the first event — place a test order on the store.
      </p>
    );
  }
  if (store.webhookHealth === 'stale') {
    return (
      <p className="text-danger text-xs">
        No event for 24 hours
        {` (last ${formatAgo(store.lastWebhookAt)})`}. Check the app is still installed and the secret has not changed.
      </p>
    );
  }
  return (
    <p className="text-xs">
      Last event received: {formatAgo(store.lastWebhookAt)}{' '}
      <span className="text-success" aria-hidden>
        ●
      </span>
    </p>
  );
}

function formatAgo(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  if (ms < 60_000) return 'just now';
  const mins = Math.round(ms / 60_000);
  if (mins < 60) return `${mins} minute${mins === 1 ? '' : 's'} ago`;
  const hours = Math.round(mins / 60);
  if (hours < 48) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  return new Date(iso).toLocaleString('en-IN');
}

function ShopifySetupGuide() {
  return (
    <div className="border-border bg-surface-muted mb-1 flex flex-col gap-2 rounded-lg border p-3 text-xs">
      <p className="font-medium">Setup guide (one app per client store)</p>
      <ol className="text-muted-foreground list-decimal space-y-1.5 pl-4">
        <li>
          Open dev.shopify.com with your agency login and create an app named <b>Podo Social</b> plus the client&apos;s name. Do not reuse the app of another store or of the AI
          SEO Bot.
        </li>
        <li>
          In Versions, paste the permissions below and the address from Step 2 (Allowed redirection URL), then release the version.
          <div className="mt-1.5">
            <ScopeListBox />
          </div>
        </li>
        <li>In Settings → Access requests → Protected customer data access, select customer data with name, email, phone and address. Shopify allows it at once.</li>
        <li>In Settings → IP allowlist, create a policy with this server&apos;s address and set it to Enforced. Shopify does not install the app on a client&apos;s store without it.</li>
        <li>On the app&apos;s Home, choose Custom distribution, enter the store&apos;s myshopify.com address and open the install link as the store&apos;s owner or staff.</li>
        <li>Copy the Client ID and Client secret from the app&apos;s Settings into Step 2 below and press Connect with Shopify.</li>
        <li>Only for WhatsApp order messages: Turn on live events, then place one test order.</li>
      </ol>
    </div>
  );
}

function GoalsPanel({ canReview, onChange }: { canReview: boolean; onChange: () => void }) {
  const { data, mutate } = useGrowth<GrowthSettings>('/settings');
  const [form, setForm] = useState<GrowthSettings | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    if (data) setForm(data);
  }, [data]);
  if (!form) return <Panel title="Goals and desk settings">Loading…</Panel>;

  const set = <K extends keyof GrowthSettings>(key: K, value: GrowthSettings[K]) => setForm({ ...form, [key]: value });
  const numOrNull = (v: string) => (v === '' ? null : Number(v));

  async function save() {
    setMsg(null);
    try {
      await growthCall('/settings', 'PUT', {
        targetRoas: form!.targetRoas,
        targetCpl: form!.targetCpl,
        dailyBudget: form!.dailyBudget,
        budgetCap: form!.budgetCap,
        blogsPerMonth: form!.blogsPerMonth,
        reportEveryDays: form!.reportEveryDays,
        brandContext: form!.brandContext || null,
        insightsEnabled: form!.insightsEnabled,
        adAdviceEnabled: form!.adAdviceEnabled,
      });
      setMsg('Saved.');
      void mutate();
      onChange();
    } catch (e) {
      setMsg(errorText(e));
    }
  }

  return (
    <Panel title="Goals and desk settings">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Field label="Target ROAS (x)">
          <NumberField className={inputClass} step="0.5" min={0.1} value={form.targetRoas} disabled={!canReview} onChange={(value) => set('targetRoas', value)} />
        </Field>
        <Field label="Target CPL (website)">
          <Input
            type="number"
            min={0}
            placeholder="200"
            value={form.targetCpl ?? ''}
            disabled={!canReview}
            onChange={(e) => set('targetCpl', numOrNull(e.target.value))}
          />
        </Field>
        <Field label="Daily budget">
          <Input type="number" min={0} value={form.dailyBudget ?? ''} disabled={!canReview} onChange={(e) => set('dailyBudget', numOrNull(e.target.value))} />
        </Field>
        <Field label="Budget cap">
          <Input type="number" min={0} value={form.budgetCap ?? ''} disabled={!canReview} onChange={(e) => set('budgetCap', numOrNull(e.target.value))} />
        </Field>
        <Field label="Blogs per month">
          <NumberField className={inputClass} min={0} max={31} value={form.blogsPerMonth} disabled={!canReview} onChange={(value) => set('blogsPerMonth', value)} />
        </Field>
        <Field label="Report every (days)">
          <NumberField className={inputClass} min={7} max={31} value={form.reportEveryDays} disabled={!canReview} onChange={(value) => set('reportEveryDays', value)} />
        </Field>
        <label className="text-muted-foreground flex items-center gap-2 self-end pb-2 text-xs">
          <input type="checkbox" checked={form.insightsEnabled} disabled={!canReview} onChange={(e) => set('insightsEnabled', e.target.checked)} />
          Daily AI check
        </label>
      </div>
      <label className="text-muted-foreground flex items-start gap-2 text-xs">
        <input
          type="checkbox"
          className="mt-0.5"
          checked={form.adAdviceEnabled}
          disabled={!canReview}
          onChange={(e) => set('adAdviceEnabled', e.target.checked)}
        />
        <span>
          <span className="text-foreground font-medium">Ad suggestions</span>
          <br />
          Suggestions only. Nothing here changes a budget or pauses an ad by itself.
        </span>
      </label>
      <Field label="Brand facts the AI may use (promise, founder, stores, season). No offers or prices it should invent.">
        <textarea
          className={textareaClass}
          value={form.brandContext ?? ''}
          disabled={!canReview}
          onChange={(e) => set('brandContext', e.target.value)}
          placeholder="e.g. Indian multi-brand beauty store, online + one physical store. Core promise: 100% authentic products. Founder appears in founder-talk reels."
        />
      </Field>
      {canReview && (
        <div className="flex items-center gap-3">
          <Button size="sm" onClick={save}>
            Save settings
          </Button>
          {msg && <span className="text-muted-foreground text-sm">{msg}</span>}
        </div>
      )}
      {form.lastInsightsAt && <p className="text-muted-foreground text-xs">Last daily check: {new Date(form.lastInsightsAt).toLocaleString('en-IN')}</p>}
    </Panel>
  );
}

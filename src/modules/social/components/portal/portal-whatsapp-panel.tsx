'use client';

import { useEffect, useState } from 'react';
import { apiFetch, ApiError } from '@/shared/lib/fetcher';
import { formatDayTime } from '../../lib/portal-calendar';
import { isWhatsAppUserId, whatsAppNumberLabel } from '../../config/whatsapp';
import type {
  PortalWhatsAppAutomation,
  PortalWhatsAppBroadcastRow,
  PortalWhatsAppConversationDetail,
  PortalWhatsAppConversationRow,
  PortalWhatsAppMessageRow,
  PortalWhatsAppSummary,
  PortalWhatsAppTemplateRow,
} from '@/modules/social/server/portal/portal-whatsapp.service';
import { LoadError } from './load-error';

type Section = 'overview' | 'chats' | 'templates' | 'broadcasts' | 'automation';

function contactNumber(contactId: string): string {
  return isWhatsAppUserId(contactId) ? whatsAppNumberLabel(contactId) : contactId;
}

function formatInr(value: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(value);
}

function count(value: number | null): string {
  return value == null ? '—' : value.toLocaleString('en-IN');
}

function qualityLabel(rating: string | null): string {
  if (!rating || rating === 'UNKNOWN') return '—';
  return rating.charAt(0) + rating.slice(1).toLowerCase();
}

function tierLabel(tier: string | null): string {
  if (!tier) return '—';
  return tier.replace(/^TIER_/, '').replace(/_/g, ' ');
}

function statusLabel(status: string): string {
  switch (status) {
    case 'pending_approval':
      return 'Waiting for agency';
    case 'cancelled':
      return 'Rejected';
    case 'sent':
      return 'Sent';
    case 'partial':
      return 'Partially sent';
    case 'sending':
      return 'Sending';
    default:
      return status;
  }
}

const MATCH_LABELS: Record<string, string> = {
  keyword: 'When someone writes',
  regex: 'When someone writes something like',
};

const REPLY_LABELS: Record<string, string> = {
  text: 'They get an answer in text',
  template: 'They get a ready message',
};

export function PortalWhatsAppPanel({
  data,
  canAct = false,
}: {
  data: PortalWhatsAppSummary;
  /** True when the agency set WhatsApp to "Can act". */
  canAct?: boolean;
}) {
  const [section, setSection] = useState<Section>('overview');
  const [summary, setSummary] = useState(data);
  const [orderDays, setOrderDays] = useState<7 | 30>(data.orderFlows?.days ?? 30);
  const [loadingOrderDays, setLoadingOrderDays] = useState(false);
  const [conversations, setConversations] = useState<PortalWhatsAppConversationRow[]>([]);
  const [chatsLoaded, setChatsLoaded] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<PortalWhatsAppConversationDetail | null>(null);
  const [loadingChat, setLoadingChat] = useState(false);
  const [replyText, setReplyText] = useState('');
  const [sending, setSending] = useState(false);
  const [templates, setTemplates] = useState<PortalWhatsAppTemplateRow[]>([]);
  const [templatesLoaded, setTemplatesLoaded] = useState(false);
  const [selectedTemplate, setSelectedTemplate] = useState<PortalWhatsAppTemplateRow | null>(null);
  const [templateTo, setTemplateTo] = useState('');
  const [templateVars, setTemplateVars] = useState<string[]>([]);
  const [broadcasts, setBroadcasts] = useState<PortalWhatsAppBroadcastRow[]>([]);
  const [broadcastsLoaded, setBroadcastsLoaded] = useState(false);
  const [broadcastName, setBroadcastName] = useState('');
  const [broadcastTemplate, setBroadcastTemplate] = useState<PortalWhatsAppTemplateRow | null>(
    null
  );
  const [broadcastPhones, setBroadcastPhones] = useState('');
  const [broadcastVars, setBroadcastVars] = useState<string[]>([]);
  const [broadcastConsent, setBroadcastConsent] = useState(false);
  const [automation, setAutomation] = useState<PortalWhatsAppAutomation | null>(null);
  const [automationLoaded, setAutomationLoaded] = useState(false);
  /** What did not load, so it says so instead of "Loading…" for ever. */
  const [failed, setFailed] = useState<Partial<Record<Section, true>>>({});
  const [tries, setTries] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (section !== 'chats' || chatsLoaded) return;
    let cancelled = false;
    void (async () => {
      try {
        const payload = await apiFetch<{ conversations: PortalWhatsAppConversationRow[] }>(
          '/api/portal/whatsapp/conversations'
        );
        if (!cancelled) {
          setConversations(payload.conversations);
          setChatsLoaded(true);
        }
      } catch {
        if (!cancelled) setFailed((current) => ({ ...current, chats: true }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [section, chatsLoaded, tries]);

  useEffect(() => {
    if ((section !== 'templates' && section !== 'broadcasts') || templatesLoaded) return;
    let cancelled = false;
    void (async () => {
      try {
        const payload = await apiFetch<{ templates: PortalWhatsAppTemplateRow[] }>(
          '/api/portal/whatsapp/templates'
        );
        if (!cancelled) {
          setTemplates(payload.templates);
          setTemplatesLoaded(true);
        }
      } catch {
        if (!cancelled) setFailed((current) => ({ ...current, templates: true }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [section, templatesLoaded, tries]);

  useEffect(() => {
    if (section !== 'broadcasts' || broadcastsLoaded) return;
    let cancelled = false;
    void (async () => {
      try {
        const payload = await apiFetch<{ broadcasts: PortalWhatsAppBroadcastRow[] }>(
          '/api/portal/whatsapp/broadcasts'
        );
        if (!cancelled) {
          setBroadcasts(payload.broadcasts);
          setBroadcastsLoaded(true);
        }
      } catch {
        if (!cancelled) setFailed((current) => ({ ...current, broadcasts: true }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [section, broadcastsLoaded, tries]);

  useEffect(() => {
    if (section !== 'automation' || automationLoaded) return;
    let cancelled = false;
    void (async () => {
      try {
        const payload = await apiFetch<PortalWhatsAppAutomation>('/api/portal/whatsapp/automation');
        if (!cancelled) {
          setAutomation(payload);
          setAutomationLoaded(true);
        }
      } catch {
        if (!cancelled) setFailed((current) => ({ ...current, automation: true }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [section, automationLoaded, tries]);

  function tryAgain() {
    setFailed({});
    setTries((current) => current + 1);
  }

  /** `fresh`: WhatsApp is asked again for the number and the totals. */
  async function loadSummary(days: 7 | 30, fresh = false) {
    setLoadingOrderDays(true);
    setError(null);
    try {
      const payload = await apiFetch<PortalWhatsAppSummary>(
        `/api/portal/whatsapp?days=${days}${fresh ? '&fresh=1' : ''}`
      );
      setSummary(payload);
      setOrderDays(days);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not refresh these numbers');
    } finally {
      setLoadingOrderDays(false);
    }
  }

  async function openConversation(conversationId: string) {
    setSelectedId(conversationId);
    setLoadingChat(true);
    setError(null);
    setReplyText('');
    try {
      const payload = await apiFetch<PortalWhatsAppConversationDetail>(
        `/api/portal/whatsapp/conversations/${conversationId}`
      );
      setDetail(payload);
    } catch (err) {
      setDetail(null);
      setError(err instanceof ApiError ? err.message : 'Could not load conversation');
    } finally {
      setLoadingChat(false);
    }
  }

  function closeConversation() {
    setSelectedId(null);
    setDetail(null);
    setReplyText('');
  }

  async function sendReply() {
    if (!selectedId || !canAct) return;
    const text = replyText.trim();
    if (!text) return;

    setSending(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{
        conversation: PortalWhatsAppConversationRow;
        message: PortalWhatsAppMessageRow;
        sendsUsedToday: number;
        dailyCap: number;
      }>(`/api/portal/whatsapp/conversations/${selectedId}/reply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      });

      setConversations((rows) =>
        rows.map((row) => (row.id === res.conversation.id ? { ...row, ...res.conversation } : row))
      );
      setDetail((current) =>
        current && current.conversation.id === res.conversation.id
          ? {
              conversation: res.conversation,
              messages: [...current.messages, res.message],
            }
          : current
      );
      setSummary((current) => ({
        ...current,
        sendsUsedToday: res.sendsUsedToday,
        dailyCap: res.dailyCap,
      }));
      setReplyText('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not send reply.');
    } finally {
      setSending(false);
    }
  }

  function pickTemplate(template: PortalWhatsAppTemplateRow) {
    setSelectedTemplate(template);
    setTemplateVars(Array.from({ length: template.variablesCount }, () => ''));
    setNotice(null);
    setError(null);
  }

  function pickBroadcastTemplate(template: PortalWhatsAppTemplateRow) {
    setBroadcastTemplate(template);
    setBroadcastVars(Array.from({ length: template.variablesCount }, () => ''));
    setError(null);
    setNotice(null);
  }

  async function sendTemplate() {
    if (!canAct || !selectedTemplate) return;
    const to = templateTo.trim();
    if (!to) {
      setError('Enter the recipient phone number with country code.');
      return;
    }
    if (templateVars.some((value) => !value.trim())) {
      setError('Fill in every template variable.');
      return;
    }

    setSending(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{
        messageId: string;
        sendsUsedToday: number;
        dailyCap: number;
      }>('/api/portal/whatsapp/templates/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to,
          templateName: selectedTemplate.name,
          language: selectedTemplate.language,
          variables: templateVars.map((value) => value.trim()),
        }),
      });
      setSummary((current) => ({
        ...current,
        sendsUsedToday: res.sendsUsedToday,
        dailyCap: res.dailyCap,
      }));
      setNotice(`Template sent to ${to}.`);
      setTemplateVars(Array.from({ length: selectedTemplate.variablesCount }, () => ''));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not send template.');
    } finally {
      setSending(false);
    }
  }

  async function submitBroadcast() {
    if (!canAct || !broadcastTemplate) return;
    const phones = broadcastPhones
      .split(/[\s,;]+/)
      .map((value) => value.trim())
      .filter(Boolean);
    if (!broadcastName.trim()) {
      setError('Name this broadcast.');
      return;
    }
    if (phones.length === 0) {
      setError('Paste at least one recipient phone number.');
      return;
    }
    if (broadcastVars.some((value) => !value.trim())) {
      setError('Fill in every template variable.');
      return;
    }
    if (!broadcastConsent) {
      setError('Confirm that recipients consented to WhatsApp marketing messages.');
      return;
    }

    setSending(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{
        id: string;
        status?: string;
        needsApproval: boolean;
        recipientCount?: number;
        sent?: number;
        total?: number;
        sendsUsedToday: number;
        dailyCap: number;
      }>('/api/portal/whatsapp/broadcasts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: broadcastName.trim(),
          templateName: broadcastTemplate.name,
          language: broadcastTemplate.language,
          phones,
          variables: broadcastVars.map((value) => value.trim()),
          consentAcknowledged: true,
        }),
      });
      setSummary((current) => ({
        ...current,
        sendsUsedToday: res.sendsUsedToday,
        dailyCap: res.dailyCap,
        broadcastsSent:
          res.needsApproval || !res.sent
            ? current.broadcastsSent
            : current.broadcastsSent + (res.sent ?? 0),
      }));
      setNotice(
        res.needsApproval
          ? `Broadcast submitted for agency approval (${res.recipientCount ?? phones.length} recipients).`
          : `Broadcast sent to ${res.sent ?? 0}/${res.total ?? phones.length} recipients.`
      );
      setBroadcastName('');
      setBroadcastPhones('');
      setBroadcastConsent(false);
      setBroadcastVars(Array.from({ length: broadcastTemplate.variablesCount }, () => ''));
      setBroadcastsLoaded(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not submit broadcast.');
    } finally {
      setSending(false);
    }
  }

  const orderFlows = summary.orderFlows;
  const tabs: { id: Section; label: string }[] = [
    { id: 'overview', label: 'Overview' },
    { id: 'chats', label: 'Chats' },
    { id: 'templates', label: 'Templates' },
    { id: 'broadcasts', label: 'Broadcasts' },
    { id: 'automation', label: 'Automation' },
  ];

  return (
    <>
      <div className="mb-6">
        <h2 className="text-foreground text-2xl font-bold">WhatsApp</h2>
        <p className="text-muted-foreground mt-1">
          {canAct
            ? 'Your number, chats, templates, and broadcasts — reply and send when allowed.'
            : 'Your number, chats, templates and automatic messages.'}
        </p>
      </div>

      <div className="border-border -mx-1 mb-6 flex [scrollbar-width:thin] gap-2 overflow-x-auto border-b pb-3">
        {tabs.map((tab) => {
          const active = section === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setSection(tab.id);
                setError(null);
                setNotice(null);
                setFailed({});
              }}
              className={`min-h-10 shrink-0 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                active
                  ? 'bg-foreground text-background'
                  : 'bg-surface-muted text-foreground hover:bg-surface-muted'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {error && section === 'overview' ? (
        <p className="mb-4 text-sm text-danger">{error}</p>
      ) : null}

      {section === 'overview' ? (
        <>
          {!summary.connected || !summary.number ? (
            <div className="border-border bg-surface mb-8 rounded-xl border p-8 text-center sm:p-12">
              <p className="text-muted-foreground">
                Ask your team to connect your WhatsApp number.
              </p>
            </div>
          ) : (
            <div className="border-border bg-surface mb-8 rounded-xl border p-5 shadow-sm">
              <p className="text-muted-foreground text-sm">Linked number</p>
              <p className="text-foreground mt-1 text-xl font-semibold">
                {summary.number.displayPhone || 'WhatsApp number'}
              </p>
              {summary.number.businessName ? (
                <p className="text-muted-foreground mt-0.5 text-sm">
                  {summary.number.businessName}
                </p>
              ) : null}
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <div>
                  <p className="text-muted-foreground text-xs">Quality rating</p>
                  <p className="text-foreground text-sm font-medium">
                    {qualityLabel(summary.number.qualityRating)}
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground text-xs">Messaging limit</p>
                  <p className="text-foreground text-sm font-medium">
                    {tierLabel(summary.number.messagingLimitTier)}
                  </p>
                </div>
              </div>
              {canAct ? (
                <p className="text-muted-foreground mt-4 text-xs">
                  Sends today: {summary.sendsUsedToday} / {summary.dailyCap}
                </p>
              ) : null}
            </div>
          )}

          {summary.connected ? (
            <div className="text-muted-foreground mb-3 flex flex-wrap items-center gap-3 text-xs">
              {summary.updatedAt ? (
                <span>Updated {formatDayTime(summary.timeZone, summary.updatedAt)}</span>
              ) : null}
              <button
                type="button"
                disabled={loadingOrderDays}
                onClick={() => void loadSummary(orderDays, true)}
                className="text-foreground min-h-10 font-medium underline disabled:opacity-50"
              >
                {loadingOrderDays ? 'Loading…' : 'Refresh'}
              </button>
            </div>
          ) : null}
          <div className="mb-8 grid gap-3 sm:grid-cols-3">
            <div className="border-border bg-surface rounded-xl border p-4 shadow-sm">
              <p className="text-muted-foreground text-sm">Sent (30d)</p>
              <p className="text-foreground mt-1 text-2xl font-bold">
                {count(summary.stats30d.sent)}
              </p>
            </div>
            <div className="border-border bg-surface rounded-xl border p-4 shadow-sm">
              <p className="text-muted-foreground text-sm">Delivered (30d)</p>
              <p className="text-foreground mt-1 text-2xl font-bold">
                {count(summary.stats30d.delivered)}
              </p>
            </div>
            <div className="border-border bg-surface rounded-xl border p-4 shadow-sm">
              <p className="text-muted-foreground text-sm">Replied (30d)</p>
              <p className="text-foreground mt-1 text-2xl font-bold">
                {count(summary.stats30d.replied)}
              </p>
            </div>
          </div>

          <div className="mb-8 grid gap-3 sm:grid-cols-3">
            <div className="border-border bg-surface rounded-xl border p-4 shadow-sm">
              <p className="text-muted-foreground text-sm">Leads messaged</p>
              <p className="text-foreground mt-1 text-2xl font-bold">{summary.leadsMessaged}</p>
            </div>
            <div className="border-border bg-surface rounded-xl border p-4 shadow-sm">
              <p className="text-muted-foreground text-sm">Lead replies</p>
              <p className="text-foreground mt-1 text-2xl font-bold">{summary.replies}</p>
            </div>
            <div className="border-border bg-surface rounded-xl border p-4 shadow-sm">
              <p className="text-muted-foreground text-sm">Broadcasts sent</p>
              <p className="text-foreground mt-1 text-2xl font-bold">{summary.broadcastsSent}</p>
            </div>
          </div>

          {summary.connected ? (
            <div className="mb-2">
              <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h3 className="text-foreground text-lg font-semibold">Order recovery</h3>
                  <p className="text-muted-foreground mt-1 text-sm">
                    People who left something in the cart and came back after a message.
                  </p>
                </div>
                <div className="flex w-full gap-2 sm:w-auto">
                  {([7, 30] as const).map((days) => {
                    const active = orderDays === days;
                    return (
                      <button
                        key={days}
                        type="button"
                        disabled={loadingOrderDays}
                        onClick={() => void loadSummary(days)}
                        className={`min-h-10 flex-1 rounded-lg px-3 py-2 text-sm font-medium sm:flex-none ${
                          active
                            ? 'bg-foreground text-background'
                            : 'bg-surface-muted text-foreground hover:bg-surface-muted'
                        } disabled:opacity-50`}
                      >
                        {days} days
                      </button>
                    );
                  })}
                </div>
              </div>
              {orderFlows ? (
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="border-border bg-surface rounded-xl border p-4 shadow-sm">
                    <p className="text-muted-foreground text-sm">Messages sent</p>
                    <p className="text-foreground mt-1 text-2xl font-bold">
                      {orderFlows.messagesSent.toLocaleString('en-IN')}
                    </p>
                  </div>
                  <div className="border-border bg-surface rounded-xl border p-4 shadow-sm">
                    <p className="text-muted-foreground text-sm">Carts recovered</p>
                    <p className="text-foreground mt-1 text-2xl font-bold">
                      {orderFlows.cartsRecovered.toLocaleString('en-IN')}
                    </p>
                  </div>
                  <div className="border-border bg-surface rounded-xl border p-4 shadow-sm">
                    <p className="text-muted-foreground text-sm">Revenue recovered</p>
                    <p className="text-foreground mt-1 text-2xl font-bold">
                      {formatInr(orderFlows.revenueRecovered)}
                    </p>
                  </div>
                  <div className="border-border bg-surface rounded-xl border p-4 shadow-sm">
                    <p className="text-muted-foreground text-sm">Cost of the messages (about)</p>
                    <p className="text-foreground mt-1 text-2xl font-bold">
                      {orderFlows.moneySpentEstimate > 0
                        ? formatInr(orderFlows.moneySpentEstimate)
                        : '–'}
                    </p>
                  </div>
                </div>
              ) : (
                <LoadError
                  message="Could not load these numbers."
                  onRetry={() => void loadSummary(orderDays)}
                />
              )}
            </div>
          ) : null}
        </>
      ) : null}

      {section === 'chats' ? (
        <>
          {!summary.connected ? (
            <div className="border-border bg-surface text-muted-foreground rounded-xl border p-12 text-center">
              Ask your team to connect your WhatsApp number.
            </div>
          ) : failed.chats ? (
            <LoadError message="Could not load your chats." onRetry={tryAgain} />
          ) : !chatsLoaded ? (
            <div className="border-border bg-surface text-muted-foreground rounded-xl border p-12 text-center">
              Loading chats…
            </div>
          ) : conversations.length === 0 ? (
            <div className="border-border bg-surface text-muted-foreground rounded-xl border p-12 text-center">
              No chats yet for your number.
            </div>
          ) : (
            <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
              <ul
                className={`divide-border border-border bg-surface max-h-[70vh] divide-y overflow-x-hidden overflow-y-auto rounded-xl border ${
                  selectedId ? 'hidden lg:block' : 'block'
                }`}
              >
                {conversations.map((conversation) => {
                  const active = conversation.id === selectedId;
                  return (
                    <li key={conversation.id}>
                      <button
                        type="button"
                        onClick={() => void openConversation(conversation.id)}
                        className={`flex min-h-14 w-full flex-col gap-1 px-4 py-3 text-left transition-colors ${
                          active ? 'bg-surface-muted' : 'hover:bg-surface-muted'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <p className="text-foreground truncate text-sm font-medium">
                            {conversation.contactName || contactNumber(conversation.contactPhone)}
                          </p>
                          <span className="text-muted-foreground shrink-0 text-xs">
                            {formatDayTime(summary.timeZone, conversation.lastMessageAt)}
                          </span>
                        </div>
                        <p className="text-muted-foreground line-clamp-2 text-sm">
                          {conversation.lastPreview || 'No preview'}
                        </p>
                        <div className="text-muted-foreground mt-1 flex flex-wrap gap-2 text-xs">
                          {conversation.withinWindow ? (
                            <span className="rounded-full bg-success/10 px-2 py-0.5 font-medium text-success">
                              You can reply
                            </span>
                          ) : (
                            <span className="bg-surface-muted text-muted-foreground rounded-full px-2 py-0.5 font-medium">
                              Only a ready message can be sent
                            </span>
                          )}
                          {conversation.unreadCount > 0 ? (
                            <span className="rounded-full bg-warning/10 px-2 py-0.5 font-medium text-warning">
                              {conversation.unreadCount} new
                            </span>
                          ) : null}
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>

              <div
                className={`border-border bg-surface min-w-0 rounded-xl border ${
                  selectedId ? 'block' : 'hidden lg:block'
                }`}
              >
                {!selectedId ? (
                  <div className="text-muted-foreground p-8 text-center text-sm">
                    Select a conversation to read the messages.
                  </div>
                ) : loadingChat ? (
                  <div className="text-muted-foreground p-8 text-center text-sm">Loading…</div>
                ) : error && !detail ? (
                  <div className="p-8 text-center text-sm text-danger">{error}</div>
                ) : detail ? (
                  <div className="flex h-full min-h-[280px] flex-col">
                    <div className="border-border flex items-start justify-between gap-3 border-b px-4 py-3">
                      <div className="min-w-0">
                        <p className="text-foreground truncate text-sm font-semibold">
                          {detail.conversation.contactName ||
                            contactNumber(detail.conversation.contactPhone)}
                        </p>
                        <p className="text-muted-foreground text-xs">
                          {contactNumber(detail.conversation.contactPhone)}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={closeConversation}
                        className="text-muted-foreground hover:text-foreground min-h-10 shrink-0 px-2 text-sm font-medium lg:hidden"
                      >
                        Back
                      </button>
                    </div>

                    <div className="max-h-[50vh] flex-1 space-y-3 overflow-x-hidden overflow-y-auto px-4 py-4">
                      {detail.messages.length === 0 ? (
                        <p className="text-muted-foreground text-sm">No messages in this chat.</p>
                      ) : (
                        detail.messages.map((message) => {
                          const outbound = message.direction === 'outbound';
                          return (
                            <div
                              key={message.id}
                              className={`flex ${outbound ? 'justify-end' : 'justify-start'}`}
                            >
                              <div
                                className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm ${
                                  outbound
                                    ? 'bg-foreground text-background'
                                    : 'bg-surface-muted text-foreground'
                                }`}
                              >
                                <p className="break-words whitespace-pre-wrap">{message.body}</p>
                                <p
                                  className={`mt-1 text-[10px] ${
                                    outbound ? 'text-background/70' : 'text-muted-foreground'
                                  }`}
                                >
                                  {formatDayTime(summary.timeZone, message.timestamp)}
                                  {message.status ? ` · ${message.status}` : ''}
                                </p>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>

                    {canAct ? (
                      <div className="border-border border-t px-4 py-3">
                        {error ? <p className="mb-2 text-sm text-danger">{error}</p> : null}
                        {!detail.conversation.withinWindow ? (
                          <p className="mb-2 text-xs text-warning">
                            The 24-hour window is closed. Use Templates to message this contact.
                          </p>
                        ) : null}
                        <label className="text-muted-foreground block text-xs font-medium">
                          Reply
                          <textarea
                            className="border-border text-foreground mt-1 w-full rounded-lg border px-3 py-2 text-sm"
                            rows={3}
                            value={replyText}
                            onChange={(event) => setReplyText(event.target.value)}
                            placeholder="Write a reply…"
                            maxLength={8000}
                            disabled={sending || !detail.conversation.withinWindow}
                          />
                        </label>
                        <button
                          type="button"
                          onClick={() => void sendReply()}
                          disabled={
                            sending || !replyText.trim() || !detail.conversation.withinWindow
                          }
                          className="bg-foreground text-background mt-2 min-h-11 w-full rounded-lg px-3 py-2 text-sm font-medium disabled:opacity-50"
                        >
                          {sending ? 'Sending…' : 'Send reply'}
                        </button>
                      </div>
                    ) : (
                      <div className="border-border text-muted-foreground border-t px-4 py-3 text-xs">
                        You can read this. Ask your team if you want to answer here.
                      </div>
                    )}
                  </div>
                ) : null}
              </div>
            </div>
          )}
        </>
      ) : null}

      {section === 'templates' ? (
        <>
          {!summary.connected ? (
            <div className="border-border bg-surface text-muted-foreground rounded-xl border p-12 text-center">
              Ask your team to connect your WhatsApp number.
            </div>
          ) : failed.templates ? (
            <LoadError message="Could not load your templates." onRetry={tryAgain} />
          ) : !templatesLoaded ? (
            <div className="border-border bg-surface text-muted-foreground rounded-xl border p-12 text-center">
              Loading templates…
            </div>
          ) : templates.length === 0 ? (
            <div className="border-border bg-surface text-muted-foreground rounded-xl border p-12 text-center">
              No approved templates on your number yet.
            </div>
          ) : (
            <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
              <ul
                className={`divide-border border-border bg-surface divide-y overflow-hidden rounded-xl border ${
                  selectedTemplate ? 'hidden lg:block' : 'block'
                }`}
              >
                {templates.map((template) => {
                  const active =
                    selectedTemplate?.name === template.name &&
                    selectedTemplate?.language === template.language;
                  return (
                    <li key={`${template.name}:${template.language}`}>
                      <button
                        type="button"
                        onClick={() => pickTemplate(template)}
                        className={`min-h-14 w-full px-4 py-3 text-left transition-colors ${
                          active ? 'bg-surface-muted' : 'hover:bg-surface-muted'
                        }`}
                      >
                        <p className="text-foreground truncate text-sm font-medium">
                          {template.name}
                        </p>
                        <p className="text-muted-foreground mt-0.5 text-xs">
                          {template.language} · {template.category}
                          {template.variablesCount > 0
                            ? ` · ${template.variablesCount} variable${
                                template.variablesCount === 1 ? '' : 's'
                              }`
                            : ''}
                        </p>
                        <p className="text-muted-foreground mt-1 line-clamp-2 text-sm">
                          {template.bodyPreview || 'No body preview'}
                        </p>
                      </button>
                    </li>
                  );
                })}
              </ul>

              <div
                className={`border-border bg-surface min-w-0 rounded-xl border p-4 ${
                  selectedTemplate ? 'block' : 'hidden lg:block'
                }`}
              >
                {!selectedTemplate ? (
                  <p className="text-muted-foreground text-sm">
                    Select a template to preview and send.
                  </p>
                ) : (
                  <>
                    <div className="mb-3 flex items-start justify-between gap-3 lg:mb-0">
                      <p className="text-foreground min-w-0 truncate text-sm font-semibold">
                        {selectedTemplate.name}
                      </p>
                      <button
                        type="button"
                        onClick={() => setSelectedTemplate(null)}
                        className="text-muted-foreground hover:text-foreground min-h-10 shrink-0 px-2 text-sm font-medium lg:hidden"
                      >
                        Back
                      </button>
                    </div>
                    <p className="text-muted-foreground mt-1 text-sm break-words whitespace-pre-wrap">
                      {selectedTemplate.bodyPreview}
                    </p>

                    {canAct ? (
                      <div className="mt-4 space-y-3">
                        {error ? <p className="text-sm text-danger">{error}</p> : null}
                        {notice ? <p className="text-sm text-success">{notice}</p> : null}
                        <label className="text-muted-foreground block text-xs font-medium">
                          Recipient phone
                          <input
                            type="text"
                            className="border-border text-foreground mt-1 w-full rounded-lg border px-3 py-2 text-sm"
                            value={templateTo}
                            onChange={(event) => setTemplateTo(event.target.value)}
                            placeholder="919876543210"
                            disabled={sending}
                          />
                        </label>
                        {selectedTemplate.variables.map((variable, index) => (
                          <label
                            key={`${variable}-${index}`}
                            className="text-muted-foreground block text-xs font-medium"
                          >
                            {variable || `Variable ${index + 1}`}
                            <input
                              type="text"
                              className="border-border text-foreground mt-1 w-full rounded-lg border px-3 py-2 text-sm"
                              value={templateVars[index] ?? ''}
                              onChange={(event) => {
                                const next = [...templateVars];
                                next[index] = event.target.value;
                                setTemplateVars(next);
                              }}
                              disabled={sending}
                            />
                          </label>
                        ))}
                        <button
                          type="button"
                          onClick={() => void sendTemplate()}
                          disabled={sending}
                          className="bg-foreground text-background min-h-11 w-full rounded-lg px-3 py-2 text-sm font-medium disabled:opacity-50"
                        >
                          {sending ? 'Sending…' : 'Send template'}
                        </button>
                        <p className="text-muted-foreground text-xs">
                          Sends today: {summary.sendsUsedToday} / {summary.dailyCap}
                        </p>
                      </div>
                    ) : (
                      <p className="text-muted-foreground mt-4 text-xs">
                        You can read this. Ask your team if you want to send messages here.
                      </p>
                    )}
                  </>
                )}
              </div>
            </div>
          )}
        </>
      ) : null}

      {section === 'broadcasts' ? (
        <>
          {!summary.connected ? (
            <div className="border-border bg-surface text-muted-foreground rounded-xl border p-12 text-center">
              Ask your team to connect your WhatsApp number.
            </div>
          ) : (
            <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
              <div className="min-w-0 space-y-4">
                <div className="border-border bg-surface rounded-xl border p-4">
                  <h3 className="text-foreground text-sm font-semibold">Your broadcasts</h3>
                  {failed.broadcasts ? (
                    <LoadError message="Could not load your broadcasts." onRetry={tryAgain} />
                  ) : !broadcastsLoaded ? (
                    <p className="text-muted-foreground mt-3 text-sm">Loading…</p>
                  ) : broadcasts.length === 0 ? (
                    <p className="text-muted-foreground mt-3 text-sm">No broadcasts yet.</p>
                  ) : (
                    <ul className="divide-border mt-3 divide-y">
                      {broadcasts.map((row) => (
                        <li key={row.id} className="py-3">
                          <p className="text-foreground text-sm font-medium">{row.name}</p>
                          <p className="text-muted-foreground mt-0.5 text-xs">
                            {row.templateName} · {row.language} · {statusLabel(row.status)} ·{' '}
                            {row.sentCount}/{row.recipientCount}
                          </p>
                          <p className="text-muted-foreground mt-0.5 text-xs">
                            {formatDayTime(summary.timeZone, row.createdAt)}
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              <div className="border-border bg-surface min-w-0 rounded-xl border p-4">
                <h3 className="text-foreground text-sm font-semibold">
                  {summary.broadcastNeedsApproval ? 'Prepare a broadcast' : 'Send a broadcast'}
                </h3>
                <p className="text-muted-foreground mt-1 text-xs">
                  {summary.broadcastNeedsApproval
                    ? 'Your team checks it before messages go out.'
                    : 'Sends immediately under your daily cap.'}
                </p>

                {canAct ? (
                  <div className="mt-4 space-y-3">
                    {error ? <p className="text-sm text-danger">{error}</p> : null}
                    {notice ? <p className="text-sm text-success">{notice}</p> : null}
                    <label className="text-muted-foreground block text-xs font-medium">
                      Campaign name
                      <input
                        type="text"
                        className="border-border text-foreground mt-1 w-full rounded-lg border px-3 py-2 text-sm"
                        value={broadcastName}
                        onChange={(event) => setBroadcastName(event.target.value)}
                        disabled={sending}
                      />
                    </label>
                    <div>
                      <p className="text-muted-foreground mb-2 text-xs font-medium">Template</p>
                      {failed.templates ? (
                        <LoadError message="Could not load your templates." onRetry={tryAgain} />
                      ) : !templatesLoaded ? (
                        <p className="text-muted-foreground text-sm">Loading templates…</p>
                      ) : (
                        <ul className="divide-border border-border max-h-40 divide-y overflow-y-auto rounded-lg border">
                          {templates.map((template) => {
                            const active =
                              broadcastTemplate?.name === template.name &&
                              broadcastTemplate?.language === template.language;
                            return (
                              <li key={`bc-${template.name}:${template.language}`}>
                                <button
                                  type="button"
                                  onClick={() => pickBroadcastTemplate(template)}
                                  className={`w-full px-3 py-2 text-left text-sm ${
                                    active
                                      ? 'bg-surface-muted font-medium'
                                      : 'hover:bg-surface-muted'
                                  }`}
                                >
                                  {template.name}
                                  <span className="text-muted-foreground ml-1 text-xs">
                                    ({template.language})
                                  </span>
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                    {broadcastTemplate
                      ? broadcastTemplate.variables.map((variable, index) => (
                          <label
                            key={`bc-var-${variable}-${index}`}
                            className="text-muted-foreground block text-xs font-medium"
                          >
                            {variable || `Variable ${index + 1}`}
                            <input
                              type="text"
                              className="border-border text-foreground mt-1 w-full rounded-lg border px-3 py-2 text-sm"
                              value={broadcastVars[index] ?? ''}
                              onChange={(event) => {
                                const next = [...broadcastVars];
                                next[index] = event.target.value;
                                setBroadcastVars(next);
                              }}
                              disabled={sending}
                            />
                          </label>
                        ))
                      : null}
                    <label className="text-muted-foreground block text-xs font-medium">
                      Recipient phones
                      <textarea
                        className="border-border text-foreground mt-1 w-full rounded-lg border px-3 py-2 text-sm"
                        rows={4}
                        value={broadcastPhones}
                        onChange={(event) => setBroadcastPhones(event.target.value)}
                        placeholder="One per line, with country code"
                        disabled={sending}
                      />
                    </label>
                    <label className="text-muted-foreground flex items-start gap-2 text-xs">
                      <input
                        type="checkbox"
                        className="mt-0.5"
                        checked={broadcastConsent}
                        onChange={(event) => setBroadcastConsent(event.target.checked)}
                        disabled={sending}
                      />
                      I confirm these recipients opted in to WhatsApp messages and can opt out via
                      STOP.
                    </label>
                    <button
                      type="button"
                      onClick={() => void submitBroadcast()}
                      disabled={sending || !broadcastTemplate}
                      className="bg-foreground text-background min-h-11 w-full rounded-lg px-3 py-2 text-sm font-medium disabled:opacity-50"
                    >
                      {sending
                        ? 'Submitting…'
                        : summary.broadcastNeedsApproval
                          ? 'Submit for approval'
                          : 'Send broadcast'}
                    </button>
                    <p className="text-muted-foreground text-xs">
                      Sends today: {summary.sendsUsedToday} / {summary.dailyCap}
                    </p>
                  </div>
                ) : (
                  <p className="text-muted-foreground mt-4 text-xs">
                    You can read this. Ask your team if you want to send messages here.
                  </p>
                )}
              </div>
            </div>
          )}
        </>
      ) : null}

      {section === 'automation' ? (
        <>
          {failed.automation || (automationLoaded && !automation) ? (
            <LoadError message="Could not load the automatic messages." onRetry={tryAgain} />
          ) : !automation ? (
            <div className="border-border bg-surface text-muted-foreground rounded-xl border p-12 text-center">
              Loading automation…
            </div>
          ) : (
            <div className="space-y-8">
              {error ? <p className="text-sm text-danger">{error}</p> : null}
              <section>
                <h3 className="text-foreground mb-3 text-lg font-semibold">Auto-replies</h3>
                {automation.autoReplies.length === 0 ? (
                  <div className="border-border bg-surface text-muted-foreground rounded-xl border p-8 text-center text-sm">
                    No auto-reply rules for your brand.
                  </div>
                ) : (
                  <div className="grid gap-3 sm:grid-cols-2">
                    {automation.autoReplies.map((rule) => (
                      <article
                        key={rule.id}
                        className="border-border bg-surface min-w-0 rounded-xl border p-4 shadow-sm"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-foreground truncate text-sm font-semibold">
                              {rule.name}
                            </p>
                            <p className="text-muted-foreground mt-0.5 text-xs">
                              {MATCH_LABELS[rule.matchType] ?? rule.matchType}
                            </p>
                          </div>
                          <span
                            className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${
                              rule.active
                                ? 'bg-success/10 text-success'
                                : 'bg-surface-muted text-muted-foreground'
                            }`}
                          >
                            {rule.active ? 'Active' : 'Off'}
                          </span>
                        </div>
                        <p className="bg-surface-muted text-foreground mt-3 rounded-lg px-3 py-2 font-mono text-xs break-all">
                          {rule.pattern}
                        </p>
                        <p className="text-muted-foreground mt-3 text-xs">
                          {REPLY_LABELS[rule.replyType] ?? rule.replyType}
                        </p>
                      </article>
                    ))}
                  </div>
                )}
              </section>

              <section>
                <h3 className="text-foreground mb-3 text-lg font-semibold">Lead flow</h3>
                <div className="border-border bg-surface rounded-xl border p-4 shadow-sm">
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-foreground text-sm font-medium">Automatic lead messages</p>
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                        automation.leadFlow.enabled
                          ? 'bg-success/10 text-success'
                          : 'bg-surface-muted text-muted-foreground'
                      }`}
                    >
                      {automation.leadFlow.enabled ? 'On' : 'Off'}
                    </span>
                  </div>
                  <ul className="text-muted-foreground mt-3 space-y-1 text-sm">
                    <li>Welcome: {automation.leadFlow.welcomeTemplate || '—'}</li>
                    <li>Follow-up 1: {automation.leadFlow.followUp1Template || '—'}</li>
                    <li>Follow-up 2: {automation.leadFlow.followUp2Template || '—'}</li>
                  </ul>
                  <p className="text-muted-foreground mt-3 text-xs">
                    Ask your team to change these messages.
                  </p>
                </div>
              </section>
            </div>
          )}
        </>
      ) : null}
    </>
  );
}

'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { EmptyState } from '@/shared/components/ui/empty-state';
import { Modal } from '@/shared/components/ui/modal';
import { apiFetch } from '@/shared/lib/fetcher';
import { useOwnOnly } from '../../hooks/use-client-rights';
import { useClientScopeKey } from '../../hooks/use-client-scope';
import { useWhatsApp } from '../../hooks/use-whatsapp';
import {
  hasLeadFilters,
  leadsUrl,
  markAfter,
  mergeLeads,
  NO_LEAD_FILTERS,
  type LeadMark,
  type LeadPage,
} from '../../lib/leads.client';
import { leadSourceLabel } from '../../lib/lead-source';
import type { LeadAnswer } from '../../types/lead';
import type { LeadWhatsAppChat, LeadWhatsAppSendResult } from '../../types/whatsapp-lead-flow';
import { sendableTemplates, templateKey } from '../whatsapp/lead-flow-card';
import { AssigneeSelect } from './assignee-select';
import { LeadFilterBar } from './lead-filters';
import { OwnOnlyLine } from './own-only-line';

const SEARCH_DEBOUNCE_MS = 300;

const STAGES = [
  { id: 'new', label: 'New' },
  { id: 'contacted', label: 'Contacted' },
  { id: 'qualified', label: 'Qualified' },
  { id: 'won', label: 'Won' },
  { id: 'lost', label: 'Lost' },
] as const;

type LeadStage = (typeof STAGES)[number]['id'];

interface Lead {
  id: string;
  source: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  stage: string;
  score: number | null;
  scoreReasons: string[];
  scoredAt: string | null;
  crmSyncedAt: string | null;
  crmExternalId: string | null;
  adName: string | null;
  waStep: number;
  waLastSentAt: string | null;
  waNextAt: string | null;
  waRepliedAt: string | null;
  waError: string | null;
  /** Only in the list; other answers of the API leave it out. */
  answers?: LeadAnswer[];
  formId: string | null;
  /** Only in the list, like the answers. */
  formName?: string | null;
  organic: boolean | null;
  fromInstagram: boolean;
  recovered: boolean;
  createdAt: string;
  clientId: string | null;
  assigneeId: string | null;
  assigneeName: string | null;
}

interface FormOption {
  id: string;
  name: string;
}

/** The lead forms these leads came from, by name. */
function formsOf(leads: Lead[]): FormOption[] {
  const names = new Map<string, string>();
  for (const { formId, formName } of leads) {
    if (formId) names.set(formId, formName ?? names.get(formId) ?? `Form ${formId}`);
  }
  return [...names]
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function badgesOf(lead: Lead): string[] {
  return [
    ...(lead.organic ? ['Organic'] : []),
    ...(lead.fromInstagram ? ['Instagram'] : []),
    ...(lead.recovered ? ['Recovered'] : []),
  ];
}

const shortDateTime = (iso: string) =>
  new Date(iso).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' });

/** One short line about where the lead stands on WhatsApp; null when nothing happened yet. */
function whatsAppStatus(lead: Lead): { text: string; bad: boolean } | null {
  if (lead.waError) return { text: `WhatsApp failed: ${lead.waError}`, bad: true };
  if (lead.waRepliedAt) return { text: 'Replied on WhatsApp', bad: false };
  if (lead.waStep === 0) return null;
  const sent = lead.waStep === 1 ? 'WhatsApp sent' : `WhatsApp sent, ${lead.waStep - 1} follow-up`;
  const next = lead.waNextAt ? `, next ${shortDateTime(lead.waNextAt)}` : '';
  return { text: sent + next, bad: false };
}

/** Another client on screen starts again: their leads, forms and sources are others. */
export function LeadsPanel({ leadId = '' }: { leadId?: string }) {
  return <LeadsBoard key={`${useClientScopeKey()}:${leadId}`} leadId={leadId} />;
}

function LeadsBoard({ leadId }: { leadId: string }) {
  const [leads, setLeads] = useState<Lead[]>([]);
  /** How many leads match in every stage, also those that are not loaded yet. */
  const [counts, setCounts] = useState<Record<string, number> | null>(null);
  const [sources, setSources] = useState<string[]>([]);
  /** The forms of the newest leads, for the filter. */
  const [forms, setForms] = useState<FormOption[]>([]);
  /** Where loading goes on: for a stage that loaded more of its own, else for the whole list. */
  const [marks, setMarks] = useState<{ all: LeadMark | null; [stage: string]: LeadMark | null }>({
    all: null,
  });
  const [loadingStage, setLoadingStage] = useState<string | null>(null);
  /** Who can get a lead of the client on screen. */
  const [team, setTeam] = useState<LeadPage<Lead>['team']>([]);
  const ownOnly = useOwnOnly();
  const [filters, setFilters] = useState({ ...NO_LEAD_FILTERS, id: leadId });
  /** What the leads on screen were asked with: the search waits for the last key. */
  const [asked, setAsked] = useState(filters);
  const askedRef = useRef(asked);
  const [error, setError] = useState<string | null>(null);
  const [givenTo, setGivenTo] = useState<string | null>(null);
  const [crmNote, setCrmNote] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const whatsapp = useWhatsApp();
  const templates = whatsapp.data?.configured ? sendableTemplates(whatsapp.data.templates) : [];
  const [selected, setSelected] = useState<string[]>([]);
  const [template, setTemplate] = useState('');
  const [sending, setSending] = useState(false);
  const [sendResult, setSendResult] = useState<LeadWhatsAppSendResult | null>(null);
  const [chatLead, setChatLead] = useState<Lead | null>(null);
  const [chat, setChat] = useState<LeadWhatsAppChat | null>(null);
  const [chatError, setChatError] = useState<string | null>(null);

  /** Newer answers about the leads on screen; the ones loaded further down stay. */
  function refreshLeads() {
    return apiFetch<LeadPage<Lead>>(leadsUrl(asked))
      .then((page) => {
        if (askedRef.current !== asked) return;
        setLeads((shown) => mergeLeads(shown, page.leads));
        setCounts(page.counts);
      })
      .catch((err: Error) => setError(err.message));
  }

  useEffect(() => {
    const timer = setTimeout(
      () => setAsked(filters),
      filters.search === askedRef.current.search ? 0 : SEARCH_DEBOUNCE_MS
    );
    return () => clearTimeout(timer);
  }, [filters]);

  useEffect(() => {
    let current = true;
    askedRef.current = asked;
    void apiFetch<LeadPage<Lead>>(leadsUrl(asked))
      .then((page) => {
        if (!current) return;
        setLeads(page.leads);
        setCounts(page.counts);
        setSources(page.sources);
        setTeam(page.team);
        setMarks({ all: markAfter(page) });
        if (!hasLeadFilters(asked)) setForms(formsOf(page.leads));
        setSelected([]);
        setSendResult(null);
        setError(null);
      })
      .catch((err: Error) => {
        if (current) setError(err.message);
      });
    return () => {
      current = false;
    };
  }, [asked]);

  const markOf = (stage: string) => (stage in marks ? marks[stage] : marks.all);

  async function loadMore(stage: LeadStage) {
    setLoadingStage(stage);
    setError(null);
    try {
      const page = await apiFetch<LeadPage<Lead>>(leadsUrl({ ...asked, stage }, markOf(stage)));
      if (askedRef.current !== asked) return;
      setLeads((shown) => mergeLeads(shown, page.leads));
      setCounts((all) => ({ ...all, [stage]: page.counts[stage] ?? 0 }));
      setMarks((all) => ({ ...all, [stage]: markAfter(page) }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load more leads');
    } finally {
      setLoadingStage(null);
    }
  }

  function toggle(leadId: string) {
    setSelected((prev) =>
      prev.includes(leadId) ? prev.filter((id) => id !== leadId) : [...prev, leadId]
    );
  }

  async function sendWhatsApp() {
    const [templateName, language] = template.split('|');
    if (!templateName || !language || selected.length === 0) return;
    if (
      !window.confirm(
        `Send the template "${templateName}" to ${selected.length} lead(s) on WhatsApp? Meta charges for each message.`
      )
    ) {
      return;
    }
    setSending(true);
    setError(null);
    setSendResult(null);
    try {
      const result = await apiFetch<LeadWhatsAppSendResult>('/api/social/leads/whatsapp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leadIds: selected, templateName, language }),
      });
      setSendResult(result);
      setSelected(result.failed.map((item) => item.leadId));
      // The refresh reads only the newest leads. One further down must not look like it got nothing.
      setLeads((shown) =>
        shown.map((lead) =>
          result.sent.includes(lead.id)
            ? { ...lead, waStep: Math.max(lead.waStep, 1), waError: null }
            : lead
        )
      );
      await refreshLeads();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send');
    } finally {
      setSending(false);
    }
  }

  function openChat(lead: Lead) {
    setChatLead(lead);
    setChat(null);
    setChatError(null);
    apiFetch<LeadWhatsAppChat>(`/api/social/leads/${lead.id}/whatsapp`)
      .then(setChat)
      .catch((err: Error) => setChatError(err.message));
  }

  async function moveStage({ id: leadId, stage: from }: Lead, stage: LeadStage) {
    setSavingId(leadId);
    setError(null);
    try {
      const response = await fetch(`/api/social/leads/${leadId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stage }),
      });
      const payload = (await response.json()) as Lead | { error?: string };
      if (!response.ok) {
        throw new Error(
          'error' in payload
            ? (payload.error ?? 'Could not update stage')
            : 'Could not update stage'
        );
      }
      const updated = payload as Lead;
      setLeads((prev) => prev.map((lead) => (lead.id === leadId ? { ...lead, ...updated } : lead)));
      setCounts((all) => ({
        ...all,
        [from]: Math.max(0, (all?.[from] ?? 0) - 1),
        [stage]: (all?.[stage] ?? 0) + 1,
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update stage');
    } finally {
      setSavingId(null);
    }
  }

  async function assign(lead: Lead, assigneeId: string | null) {
    setSavingId(lead.id);
    setError(null);
    setGivenTo(null);
    try {
      const [updated] = await apiFetch<Lead[]>('/api/social/leads', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leadIds: [lead.id], assigneeId }),
      });
      if (ownOnly.keepsSeeing(lead.clientId, assigneeId)) {
        setLeads((prev) => prev.map((row) => (row.id === lead.id ? { ...row, ...updated } : row)));
        return;
      }
      setGivenTo(updated?.assigneeName ?? 'someone else');
      setSelected((prev) => prev.filter((id) => id !== lead.id));
      setLeads((prev) => prev.filter((row) => row.id !== lead.id));
      setCounts((all) => ({ ...all, [lead.stage]: Math.max(0, (all?.[lead.stage] ?? 0) - 1) }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not change who handles this lead');
    } finally {
      setSavingId(null);
    }
  }

  async function scoreLead(leadId: string) {
    setBusyId(leadId);
    setError(null);
    try {
      const response = await fetch(`/api/social/leads/${leadId}/score`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pushToCrm: false }),
      });
      const payload = (await response.json()) as Lead | { error?: string };
      if (!response.ok) {
        throw new Error(
          'error' in payload ? (payload.error ?? 'Could not score lead') : 'Could not score lead'
        );
      }
      const updated = payload as Lead;
      setLeads((prev) => prev.map((lead) => (lead.id === leadId ? { ...lead, ...updated } : lead)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not score lead');
    } finally {
      setBusyId(null);
    }
  }

  async function pushLead(leadId: string) {
    setBusyId(leadId);
    setError(null);
    setCrmNote(null);
    try {
      const response = await fetch(`/api/social/leads/${leadId}/push`, { method: 'POST' });
      const payload = (await response.json()) as
        (Lead & { crmNote?: string | null }) | { error?: string };
      if (!response.ok) {
        throw new Error(
          'error' in payload ? (payload.error ?? 'Could not send to CRM') : 'Could not send to CRM'
        );
      }
      const { crmNote: note, ...updated } = payload as Lead & { crmNote?: string | null };
      setCrmNote(note ?? null);
      setLeads((prev) => prev.map((lead) => (lead.id === leadId ? { ...lead, ...updated } : lead)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send to CRM');
    } finally {
      setBusyId(null);
    }
  }

  const shownStages = STAGES.filter((stage) => !asked.stage || stage.id === asked.stage);
  const total = Object.values(counts ?? {}).reduce((sum, count) => sum + count, 0);

  return (
    <div className="space-y-3">
      {error && <p className="text-danger text-sm">{error}</p>}
      {crmNote && <p className="text-warning text-sm">{crmNote}</p>}
      <OwnOnlyLine what="leads" />
      <p role="status" className="text-sm empty:hidden">
        {givenTo && `Given to ${givenTo}.`}
      </p>
      <LeadFilterBar
        filters={filters}
        onChange={setFilters}
        stages={STAGES}
        sources={sources}
        forms={forms}
      />
      {templates.length > 0 && leads.length > 0 && (
        <div className="border-border bg-surface flex flex-wrap items-center gap-2 rounded-xl border p-3">
          <span className="text-sm font-medium">
            {selected.length > 0 ? `${selected.length} selected` : 'Tick leads to message them'}
          </span>
          <select
            aria-label="WhatsApp template"
            className="border-border bg-background h-8 min-w-0 flex-1 rounded-lg border px-2 text-sm"
            value={template}
            onChange={(event) => setTemplate(event.target.value)}
          >
            <option value="">Choose a WhatsApp template</option>
            {templates.map((item) => (
              <option key={item.id} value={templateKey(item.name, item.language)}>
                {item.name} ({item.language})
              </option>
            ))}
          </select>
          <Button
            size="sm"
            disabled={sending || selected.length === 0 || !template}
            onClick={() => void sendWhatsApp()}
          >
            {sending ? 'Sending…' : 'Send WhatsApp'}
          </Button>
        </div>
      )}
      {sendResult && (
        <div className="border-border rounded-xl border p-3 text-sm" role="status">
          <p>
            Sent to {sendResult.sent.length} lead(s)
            {sendResult.failed.length > 0 ? `, ${sendResult.failed.length} not sent:` : '.'}
          </p>
          {sendResult.failed.length > 0 && (
            <ul className="text-danger mt-1 list-disc pl-5 text-xs">
              {sendResult.failed.map((item) => (
                <li key={item.leadId}>
                  {item.name}: {item.reason}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {!counts ? (
        !error && <p className="text-muted-foreground text-sm">Loading leads…</p>
      ) : total === 0 ? (
        hasLeadFilters(asked) ? (
          <EmptyState
            title="No leads match"
            action={<Button onClick={() => setFilters(NO_LEAD_FILTERS)}>Clear filters</Button>}
          />
        ) : (
          <EmptyState
            title="No leads yet"
            description="People who fill in a lead form, or write from a WhatsApp ad, show up here."
          />
        )
      ) : (
        <div className="grid gap-3 md:grid-cols-3 xl:grid-cols-5">
          {shownStages.map((column) => {
            const columnLeads = leads.filter((lead) => lead.stage === column.id);
            return (
              <section
                key={column.id}
                className="border-border bg-surface-muted/30 min-h-64 rounded-2xl border p-3"
              >
                <header className="mb-3 flex items-center justify-between gap-2">
                  <h3 className="text-sm font-medium">{column.label}</h3>
                  <span className="text-muted-foreground text-xs">{counts?.[column.id] ?? 0}</span>
                </header>
                <ul className="space-y-2">
                  {columnLeads.map((lead) => {
                    const waStatus = whatsAppStatus(lead);
                    return (
                      <li
                        key={lead.id}
                        className="border-border bg-background rounded-xl border p-3"
                      >
                        <div className="flex items-start justify-between gap-2">
                          {templates.length > 0 && (
                            <input
                              type="checkbox"
                              className="mt-0.5 h-4 w-4 shrink-0"
                              aria-label={`Select ${lead.name || 'lead'}`}
                              checked={selected.includes(lead.id)}
                              onChange={() => toggle(lead.id)}
                            />
                          )}
                          <p className="min-w-0 flex-1 text-sm font-medium">
                            {lead.name || 'Untitled lead'}
                          </p>
                          {lead.score != null && (
                            <span className="border-border text-muted-foreground shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] font-medium">
                              {lead.score}
                            </span>
                          )}
                        </div>
                        <p className="text-muted-foreground mt-0.5 truncate text-xs">
                          {leadSourceLabel(lead.source)}
                          {lead.adName ? ` · ${lead.adName}` : ''}
                        </p>
                        {lead.formName && (
                          <p
                            className="text-muted-foreground truncate text-xs"
                            title={lead.formName}
                          >
                            Form: {lead.formName}
                          </p>
                        )}
                        {badgesOf(lead).length > 0 && (
                          <p className="mt-1 flex flex-wrap gap-1">
                            {badgesOf(lead).map((badge) => (
                              <span
                                key={badge}
                                className="bg-surface-muted text-muted-foreground rounded-md px-1.5 py-0.5 text-[10px]"
                                title={
                                  badge === 'Recovered'
                                    ? 'Found later on Meta. No WhatsApp or CRM message was sent by itself.'
                                    : undefined
                                }
                              >
                                {badge}
                              </span>
                            ))}
                          </p>
                        )}
                        <p className="text-muted-foreground truncate text-xs">
                          {lead.phone || lead.email || '—'}
                        </p>
                        {lead.phone && lead.email && (
                          <p className="text-muted-foreground truncate text-xs">{lead.email}</p>
                        )}
                        {lead.answers && lead.answers.length > 0 && (
                          <details className="mt-1 text-xs">
                            <summary className="text-muted-foreground cursor-pointer">
                              Form answers ({lead.answers.length})
                            </summary>
                            <dl className="mt-1 space-y-1">
                              {lead.answers.map((item, index) => (
                                <div key={index}>
                                  <dt className="text-muted-foreground">{item.question}</dt>
                                  <dd className="break-words whitespace-pre-wrap">{item.answer}</dd>
                                </div>
                              ))}
                            </dl>
                          </details>
                        )}
                        {waStatus && (
                          <p
                            className={`mt-1 text-[10px] ${waStatus.bad ? 'text-danger' : 'text-muted-foreground'}`}
                          >
                            {waStatus.text}
                          </p>
                        )}
                        {lead.crmSyncedAt && (
                          <p className="text-muted-foreground mt-1 text-[10px]">
                            Sent to CRM {new Date(lead.crmSyncedAt).toLocaleDateString()}
                          </p>
                        )}
                        <label className="mt-2 block">
                          <span className="sr-only">Stage</span>
                          <select
                            className="border-border bg-background mt-1 w-full rounded-lg border px-2 py-1 text-xs"
                            value={lead.stage}
                            disabled={savingId === lead.id}
                            onChange={(event) => {
                              void moveStage(lead, event.target.value as LeadStage);
                            }}
                          >
                            {STAGES.map((stage) => (
                              <option key={stage.id} value={stage.id}>
                                {stage.label}
                              </option>
                            ))}
                          </select>
                        </label>
                        {team.length > 0 ? (
                          <AssigneeSelect
                            aria-label={`Who handles ${lead.name || 'this lead'}`}
                            className="mt-1.5 h-7 px-2 text-xs"
                            assigneeId={lead.assigneeId}
                            assigneeName={lead.assigneeName}
                            members={team}
                            allowNobody={ownOnly.mayLeaveToNobody(lead.clientId)}
                            disabled={savingId === lead.id}
                            onAssign={(assigneeId) => void assign(lead, assigneeId)}
                          />
                        ) : (
                          lead.assigneeName && (
                            <p className="text-muted-foreground mt-1.5 truncate text-xs">
                              Handled by {lead.assigneeName}
                            </p>
                          )
                        )}
                        <div className="mt-2 flex flex-wrap gap-1">
                          <button
                            type="button"
                            className="border-border text-muted-foreground hover:bg-surface-muted rounded-md border px-1.5 py-0.5 text-[10px]"
                            disabled={busyId === lead.id}
                            onClick={() => {
                              void scoreLead(lead.id);
                            }}
                          >
                            Score
                          </button>
                          <button
                            type="button"
                            className="border-border text-muted-foreground hover:bg-surface-muted rounded-md border px-1.5 py-0.5 text-[10px]"
                            disabled={busyId === lead.id}
                            onClick={() => {
                              void pushLead(lead.id);
                            }}
                          >
                            Send to CRM
                          </button>
                          {lead.phone && (
                            <button
                              type="button"
                              className="border-border text-muted-foreground hover:bg-surface-muted rounded-md border px-1.5 py-0.5 text-[10px]"
                              onClick={() => openChat(lead)}
                            >
                              WhatsApp chat
                            </button>
                          )}
                        </div>
                      </li>
                    );
                  })}
                  {columnLeads.length === 0 && (counts?.[column.id] ?? 0) === 0 && (
                    <li className="text-muted-foreground px-1 py-4 text-xs">No leads</li>
                  )}
                </ul>
                {markOf(column.id) && (counts?.[column.id] ?? 0) > columnLeads.length && (
                  <Button
                    variant="secondary"
                    size="sm"
                    className="mt-3 w-full"
                    disabled={loadingStage !== null}
                    onClick={() => void loadMore(column.id)}
                  >
                    {loadingStage === column.id ? 'Loading…' : 'Load more'}
                  </Button>
                )}
              </section>
            );
          })}
        </div>
      )}
      <Modal
        open={chatLead !== null}
        title={chatLead?.name || chatLead?.phone || 'WhatsApp chat'}
        description={chat?.waId ? `+${chat.waId}` : undefined}
        onClose={() => setChatLead(null)}
      >
        {chatError ? (
          <p className="text-danger text-sm">{chatError}</p>
        ) : !chat ? (
          <p className="text-muted-foreground text-sm">Loading chat…</p>
        ) : chat.messages.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            {chat.waId
              ? 'No WhatsApp messages with this lead yet.'
              : 'This lead has no usable phone number.'}
          </p>
        ) : (
          <ul className="max-h-[55vh] space-y-2 overflow-y-auto">
            {chat.messages.map((item) => (
              <li
                key={item.id}
                className={`max-w-[85%] rounded-xl px-3 py-2 text-sm ${
                  item.direction === 'inbound' ? 'bg-surface-muted' : 'bg-primary/10 ml-auto'
                }`}
              >
                <p className="break-words whitespace-pre-wrap">{item.body}</p>
                <p className="text-muted-foreground mt-1 text-[10px]">
                  {item.direction === 'inbound' ? 'Lead' : item.senderLabel || 'You'} ·{' '}
                  {shortDateTime(item.timestamp)}
                  {item.direction === 'outbound' && item.status ? ` · ${item.status}` : ''}
                </p>
              </li>
            ))}
          </ul>
        )}
        <p className="text-muted-foreground mt-4 text-xs">
          To reply, open this chat on the WhatsApp page of the dashboard.
        </p>
      </Modal>
    </div>
  );
}

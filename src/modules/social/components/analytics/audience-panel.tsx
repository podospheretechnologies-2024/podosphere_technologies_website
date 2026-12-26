'use client';

import Link from 'next/link';
import useSWR from 'swr';
import { useState } from 'react';
import { Card } from '@/shared/components/ui/card';
import { Input } from '@/shared/components/ui/input';
import { Button } from '@/shared/components/ui/button';
import { Sparkles, Trash } from 'lucide-react';
import dayjs from 'dayjs';
import { apiFetch } from '@/shared/lib/fetcher';
import { SOCIAL_BASE_PATH } from '../../config/navigation';
import { useClientScope } from '../../hooks/use-client-scope';

const fetcher = (url: string) => fetch(url).then((r) => r.json());

interface CompetitorTopPost {
  id: string;
  caption: string | null;
  likeCount: number;
  commentsCount: number;
  mediaType: string;
  permalink: string | null;
  timestamp: string;
  thumbnailUrl: string | null;
}

interface CompetitorSummary {
  summary: string;
  themes: string[];
  whatWorks: string[];
}

interface CompetitorRow {
  id: string;
  /** Null for a competitor from before competitors had a client. */
  customerId: string | null;
  name: string;
  platform: string;
  externalId: string;
  snapshots: {
    id: string;
    followers: number;
    postsCount: number | null;
    engagementRate: number | null;
    date: string;
  }[];
  topPosts: CompetitorTopPost[];
}

export function AudiencePanel() {
  const { scopeKey, clients } = useClientScope();
  const clientChosen = scopeKey !== 'all' && scopeKey !== 'unassigned';
  const { data, error, mutate } = useSWR(
    ['/api/social/analytics/audience', scopeKey],
    ([url]) => fetcher(url)
  );
  const [newCompetitor, setNewCompetitor] = useState({
    name: '',
    platform: 'instagram',
    externalId: '',
  });
  const [loading, setLoading] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [summaryById, setSummaryById] = useState<Record<string, CompetitorSummary>>({});
  const [summaryLoadingId, setSummaryLoadingId] = useState<string | null>(null);
  const [summaryErrorById, setSummaryErrorById] = useState<Record<string, string>>({});

  if (error) return <div className="text-danger">Failed to load audience data</div>;
  if (!data) return <div className="text-muted-foreground animate-pulse">Loading audience data...</div>;

  const {
    integrations,
    competitors,
    totalAudienceSize = 0,
    aiSummaryAvailable = false,
    canSyncCompetitors = true,
  } = data as {
    integrations: { id: string; name: string; providerIdentifier: string; followers?: number }[];
    competitors: CompetitorRow[];
    totalAudienceSize?: number;
    aiSummaryAvailable?: boolean;
    canSyncCompetitors?: boolean;
  };

  const handleAddCompetitor = async () => {
    if (!newCompetitor.name || !newCompetitor.externalId) return;
    setLoading(true);
    setFormError(null);
    try {
      await apiFetch('/api/social/analytics/competitors', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newCompetitor),
      });
      setNewCompetitor({ name: '', platform: 'instagram', externalId: '' });
      void mutate();
    } catch (addError) {
      setFormError(addError instanceof Error ? addError.message : 'Could not add the competitor');
    } finally {
      setLoading(false);
    }
  };

  const handleAssignClient = async (id: string, customerId: string) => {
    setLoading(true);
    setFormError(null);
    try {
      await apiFetch('/api/social/analytics/competitors', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, customerId }),
      });
      await mutate();
    } catch (assignError) {
      setFormError(assignError instanceof Error ? assignError.message : 'Could not save the client');
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteCompetitor = async (id: string) => {
    if (!confirm('Are you sure you want to delete this competitor?')) return;
    setLoading(true);
    await fetch(`/api/social/analytics/competitors?id=${id}`, { method: 'DELETE' });
    mutate();
    setLoading(false);
  };

  const handleSummarise = async (id: string) => {
    setSummaryLoadingId(id);
    setSummaryErrorById((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    try {
      const res = await fetch(`/api/social/analytics/competitors/${id}/summary`, {
        method: 'POST',
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSummaryErrorById((prev) => ({
          ...prev,
          [id]: body.error || 'Could not generate summary',
        }));
        return;
      }
      setSummaryById((prev) => ({
        ...prev,
        [id]: {
          summary: body.summary,
          themes: body.themes ?? [],
          whatWorks: body.whatWorks ?? [],
        },
      }));
    } catch {
      setSummaryErrorById((prev) => ({
        ...prev,
        [id]: 'Could not generate summary',
      }));
    } finally {
      setSummaryLoadingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <Card className="p-6">
        <h2 className="text-lg font-bold mb-4">Your Audience Growth</h2>
        <div className="flex gap-12">
          <div>
            <div className="text-sm text-muted-foreground font-medium">Total Audience Size</div>
            <div className="text-4xl font-extrabold mt-1">{totalAudienceSize.toLocaleString()}</div>
          </div>
        </div>

        {integrations.length > 0 && (
          <div className="border-border mt-8 border-t pt-6">
            <h3 className="text-sm font-semibold mb-4 text-muted-foreground uppercase">Followers by Channel</h3>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              {integrations.map((channel) => {
                const count = channel.followers ?? 0;
                return (
                  <div key={channel.id} className="bg-surface-muted p-4 rounded-xl border border-border">
                    <div className="font-semibold text-foreground line-clamp-1">{channel.name}</div>
                    <div className="text-xs text-muted-foreground capitalize">{channel.providerIdentifier}</div>
                    <div className="text-2xl font-bold mt-2">{Number(count).toLocaleString()}</div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </Card>

      <Card className="p-6">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h2 className="text-lg font-bold">Competitor Tracking</h2>
            <p className="text-muted-foreground text-sm mt-1">
              Track followers and their top posts this month via Meta Business Discovery.
            </p>
            {!canSyncCompetitors && (
              <p className="text-danger mt-2 text-sm">
                Competitor numbers need one working Instagram channel in this workspace. Connect or
                reconnect one in{' '}
                <Link href={`${SOCIAL_BASE_PATH}/channels`} className="underline">
                  Channels
                </Link>
                .
              </p>
            )}
          </div>
        </div>

        {!clientChosen ? (
          <p className="text-muted-foreground mb-8 text-sm">
            Pick a client in the client switcher to add a competitor for it.
          </p>
        ) : (
          <div className="bg-surface-muted border border-border rounded-xl p-4 mb-8 flex flex-wrap gap-4 items-end">
            <label className="flex-1 space-y-1">
              <span className="text-sm font-medium text-foreground">Competitor Name</span>
              <Input
                value={newCompetitor.name}
                onChange={(e) => setNewCompetitor({ ...newCompetitor, name: e.target.value })}
                placeholder="e.g. Nike"
              />
            </label>
            <label className="flex-1 space-y-1">
              <span className="text-sm font-medium text-foreground">Instagram Username</span>
              <Input
                value={newCompetitor.externalId}
                onChange={(e) => setNewCompetitor({ ...newCompetitor, externalId: e.target.value })}
                placeholder="e.g. nike"
              />
            </label>
            <Button
              onClick={handleAddCompetitor}
              disabled={loading || !newCompetitor.name || !newCompetitor.externalId}
            >
              Add Competitor
            </Button>
          </div>
        )}
        {formError && <p className="text-danger mb-6 text-sm">{formError}</p>}

        {competitors.length === 0 ? (
          <div className="text-center py-12 text-muted-foreground">
            {clientChosen
              ? 'No competitors added for this client yet. Add one above to start tracking!'
              : 'No competitors added yet.'}
          </div>
        ) : (
          <div className="space-y-6">
            {competitors.map((comp) => {
              const latestSnapshot = comp.snapshots[comp.snapshots.length - 1];
              const summary = summaryById[comp.id];
              const summaryError = summaryErrorById[comp.id];
              return (
                <div key={comp.id} className="border border-border rounded-xl p-4 space-y-4">
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <h3 className="font-bold text-foreground text-lg">{comp.name}</h3>
                      <div className="text-sm text-muted-foreground">
                        @{comp.externalId} • {comp.platform}
                      </div>
                      {comp.customerId === null && clients.length > 0 && (
                        <select
                          value=""
                          disabled={loading}
                          onChange={(e) => void handleAssignClient(comp.id, e.target.value)}
                          className="border-border bg-surface mt-2 h-8 rounded-lg border px-2 text-xs"
                          aria-label={`Client of ${comp.name}`}
                        >
                          <option value="" disabled>
                            No client yet: choose one
                          </option>
                          {clients.map((client) => (
                            <option key={client.id} value={client.id}>
                              {client.name}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>

                    <div className="flex items-center gap-8 text-right">
                      {latestSnapshot ? (
                        <>
                          <div>
                            <div className="text-xs text-muted-foreground font-medium uppercase">Followers</div>
                            <div className="font-bold text-xl tabular-nums">
                              {latestSnapshot.followers.toLocaleString()}
                            </div>
                          </div>
                          <div>
                            <div className="text-xs text-muted-foreground font-medium uppercase">Posts</div>
                            <div className="font-bold text-xl tabular-nums">
                              {latestSnapshot.postsCount?.toLocaleString() || '-'}
                            </div>
                          </div>
                          {latestSnapshot.engagementRate != null && (
                            <div>
                              <div className="text-xs text-muted-foreground font-medium uppercase">Eng. rate</div>
                              <div className="font-bold text-xl tabular-nums">
                                {latestSnapshot.engagementRate.toFixed(2)}%
                              </div>
                            </div>
                          )}
                        </>
                      ) : (
                        <div className="text-sm text-muted-foreground italic">
                          {canSyncCompetitors ? 'Syncing tonight...' : 'No numbers yet'}
                        </div>
                      )}
                      {aiSummaryAvailable && (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => handleSummarise(comp.id)}
                          disabled={summaryLoadingId === comp.id || loading || !comp.topPosts?.length}
                          className="gap-1.5"
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          {summaryLoadingId === comp.id ? 'Summarising…' : 'AI summary'}
                        </Button>
                      )}
                      <button
                        onClick={() => handleDeleteCompetitor(comp.id)}
                        className="p-2 text-muted-foreground hover:text-danger transition bg-surface border border-border rounded-lg shadow-sm hover:shadow"
                        disabled={loading}
                        aria-label={`Delete ${comp.name}`}
                      >
                        <Trash className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {comp.topPosts?.length > 0 && (
                    <div>
                      <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-3">
                        Top posts this month
                      </h4>
                      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                        {comp.topPosts.map((post) => (
                          <a
                            key={post.id}
                            href={post.permalink || undefined}
                            target={post.permalink ? '_blank' : undefined}
                            rel={post.permalink ? 'noreferrer' : undefined}
                            className={`block rounded-lg border border-border bg-surface-muted p-3 text-left ${
                              post.permalink ? 'hover:border-muted-foreground transition' : ''
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 mb-1">
                              <span className="text-[10px] font-semibold uppercase text-muted-foreground">
                                {post.mediaType.replace('_', ' ')}
                              </span>
                              {post.timestamp && (
                                <span className="text-[10px] text-muted-foreground">
                                  {dayjs(post.timestamp).format('D MMM')}
                                </span>
                              )}
                            </div>
                            <p className="text-sm text-foreground line-clamp-3 min-h-[3.75rem]">
                              {post.caption?.trim() || 'No caption'}
                            </p>
                            <div className="mt-2 flex gap-3 text-xs text-muted-foreground tabular-nums">
                              <span>{post.likeCount.toLocaleString()} likes</span>
                              <span>{post.commentsCount.toLocaleString()} comments</span>
                            </div>
                          </a>
                        ))}
                      </div>
                    </div>
                  )}

                  {latestSnapshot && (!comp.topPosts || comp.topPosts.length === 0) && (
                    <p className="text-sm text-muted-foreground">
                      No posts from this month in the latest sync yet.
                    </p>
                  )}

                  {summaryError && <p className="text-sm text-danger">{summaryError}</p>}

                  {summary && (
                    <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 space-y-3">
                      <h4 className="text-sm font-semibold text-foreground">What is working</h4>
                      <p className="text-sm text-foreground whitespace-pre-wrap">{summary.summary}</p>
                      {summary.themes.length > 0 && (
                        <div>
                          <div className="text-xs font-medium uppercase text-muted-foreground mb-1">Themes</div>
                          <ul className="list-disc list-inside text-sm text-foreground space-y-0.5">
                            {summary.themes.map((theme) => (
                              <li key={theme}>{theme}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {summary.whatWorks.length > 0 && (
                        <div>
                          <div className="text-xs font-medium uppercase text-muted-foreground mb-1">
                            Patterns
                          </div>
                          <ul className="list-disc list-inside text-sm text-foreground space-y-0.5">
                            {summary.whatWorks.map((item) => (
                              <li key={item}>{item}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Card>
    </div>
  );
}

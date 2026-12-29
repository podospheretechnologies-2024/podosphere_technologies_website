'use client';

import dayjs, { type Dayjs } from 'dayjs';
import { useSearchParams } from 'next/navigation';
import { ChevronLeft, ChevronRight, FileSpreadsheet, Megaphone, Plus, Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { UNASSIGNED_CLIENT_SCOPE } from '@/shared/config/client-scope';
import { cn } from '@/shared/lib/cn';
import { CALENDAR_VIEW_LABELS, CALENDAR_VIEWS } from '../../config/calendar';
import { POST_STATUS, type PostStatus } from '../../config/post-status';
import { useCalendarAddress } from '../../hooks/use-calendar-address';
import { useCampaignThemes } from '../../hooks/use-campaign-themes';
import { useChannelFilter } from '../../hooks/use-channel-filter';
import { useChannels } from '../../hooks/use-channels';
import { usePostRights } from '../../hooks/use-client-rights';
import { useClientScope } from '../../hooks/use-client-scope';
import { useFileDrop } from '../../hooks/use-file-drop';
import { useCalendarPosts, usePostGroup } from '../../hooks/use-posts';
import { useTags } from '../../hooks/use-settings';
import {
  daysInRange,
  formatRangeLabel,
  getCalendarRange,
  shiftCursor,
  type DraggedPost,
} from '../../lib/calendar';
import { canChangePost, postRightsHint } from '../../lib/post-rights';
import { csvImportSuccessText } from '../../lib/csv-import.client';
import {
  reschedulePost,
  revalidatePosts,
  deletePostGroup,
  deletePostQuestion,
  fetchPostGroup,
  toDateTimeLocal,
} from '../../lib/posts.client';
import { replaceQueryParam } from '../../lib/query-param.client';
import type { CampaignThemeItem } from '../../types/campaign-theme';
import type { PostListItem } from '../../types/post';
import { UpcomingOccasions, type OccasionSeed } from '../ai/upcoming-occasions';
import { CampaignThemeBar } from '../campaign/campaign-theme-bar';
import { CampaignThemeDialog } from '../campaign/campaign-theme-dialog';
import { ChannelAvatar } from '../channels/channel-avatar';
import { ProviderMark } from '../channels/provider-mark';
import { DocumentsButton } from '../documents/documents-button';
import { CsvImportDialog } from '../posts/csv-import-dialog';
import { PostComposer, type ComposerInitialItem } from '../posts/composer/post-composer';
import { PostsList } from '../posts/posts-list';
import { SuccessToast } from '../shell/success-toast';
import { ClientApprovalLine } from './client-approval-line';
import { MonthView } from './month-view';
import { PostViewModal } from './post-view-modal';
import { TimeGridView } from './time-grid-view';

const LEGEND: PostStatus[] = ['draft', 'team', 'client', 'change', 'scheduled', 'published'];

type ComposerState =
  | { open: false }
  | {
      open: true;
      group: string | null;
      copyFrom?: string;
      defaultDate?: string;
      initialItems?: ComposerInitialItem[];
      initialFiles?: File[];
    };

export function SocialCalendar() {
  const rights = usePostRights();
  const { canDraft } = rights;
  const rightsHint = postRightsHint(rights);
  const { view, cursor, tagId: tagFilterId, show, setTagId } = useCalendarAddress();
  const [composer, setComposer] = useState<ComposerState>({ open: false });
  const [csvImportOpen, setCsvImportOpen] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [campaign, setCampaign] = useState<{ month?: string } | null>(null);
  const { selectedClientId, clients, scopeKey, setSelectedClientId } = useClientScope();
  const client = clients.find((entry) => entry.id === scopeKey) ?? null;
  /** A post opened to look at, because it cannot be changed. */
  const [viewed, setViewed] = useState<string | null>(null);

  const [documentsOpen, setDocumentsOpen] = useState(false);

  // `?post=<group>&client=<id>` or `?documents=open&client=<id>`, from a notification or its email:
  // opens that post, or the client's documents, once the calendar shows that client.
  const params = useSearchParams();
  const linkedGroup = params.get('post');
  const linksDocuments = params.get('documents') === 'open';
  const linkedClient = linkedGroup || linksDocuments ? params.get('client') : null;
  const isLinkedClient = !linkedClient || linkedClient === scopeKey;
  const mustSwitch = !isLinkedClient && clients.some((entry) => entry.id === linkedClient);
  const { data: linkedPost, error: linkedError } = usePostGroup(
    isLinkedClient ? linkedGroup : null
  );
  const editsLinked =
    linkedPost && linkedPost.state !== 'published' && canChangePost(rights, linkedPost.state);

  useEffect(() => {
    if (!mustSwitch) return;
    setSelectedClientId(linkedClient).catch(() =>
      setActionError('Could not switch to the client of this link. Pick it at the top.')
    );
  }, [mustSwitch, linkedClient, setSelectedClientId]);

  function closeLinked() {
    if (!linkedGroup) return;
    if (linkedPost) show({ day: dayjs(linkedPost.publishDate) });
    replaceQueryParam('post', null);
    replaceQueryParam('client', null);
  }

  function closeDocuments() {
    setDocumentsOpen(false);
    if (!linksDocuments) return;
    replaceQueryParam('documents', null);
    replaceQueryParam('client', null);
  }
  const campaignClient =
    canDraft && selectedClientId !== UNASSIGNED_CLIENT_SCOPE ? selectedClientId : null;
  // Undefined without the permission to make drafts for this client; the button is hidden then.
  const { data: campaigns, mutate: mutateCampaigns } = useCampaignThemes(campaignClient);
  const [channelFilter, setChannelFilter] = useChannelFilter();
  const [channelQuery, setChannelQuery] = useState('');
  const [channelMenuOpen, setChannelMenuOpen] = useState(false);
  const channelPickerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!toast) {
      return;
    }
    const timer = window.setTimeout(() => setToast(null), 2800);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!channelMenuOpen) {
      return;
    }
    function onPointerDown(event: MouseEvent) {
      if (channelPickerRef.current && !channelPickerRef.current.contains(event.target as Node)) {
        setChannelMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [channelMenuOpen]);

  const range = getCalendarRange(view, cursor);
  const { data: posts, error, isLoading } = useCalendarPosts(view === 'list' ? null : range);
  const { data: channelsData } = useChannels();
  const channels = channelsData?.channels ?? [];

  const { data: allTags } = useTags();
  const tagOptions = useMemo(() => {
    const shown = view === 'list' ? (allTags ?? []) : (posts ?? []).flatMap((post) => post.tags);
    const names = new Map(shown.map((tag) => [tag.id, tag.name]));
    if (tagFilterId && !names.has(tagFilterId)) {
      names.set(tagFilterId, allTags?.find((tag) => tag.id === tagFilterId)?.name ?? 'Chosen tag');
    }
    return [...names].sort((a, b) => a[1].localeCompare(b[1]));
  }, [view, posts, allTags, tagFilterId]);

  const taggedPosts = useMemo(
    () =>
      (posts ?? []).filter(
        (post) => tagFilterId === null || post.tags.some((tag) => tag.id === tagFilterId)
      ),
    [posts, tagFilterId]
  );

  const channelPostCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const post of taggedPosts) {
      counts.set(post.channel.id, (counts.get(post.channel.id) ?? 0) + 1);
    }
    return counts;
  }, [taggedPosts]);

  const totalPostsInRange = taggedPosts.length;

  const channelOptions = useMemo(() => {
    const q = channelQuery.trim().toLowerCase();
    const filtered = !q
      ? channels
      : channels.filter(
          (channel) =>
            channel.name.toLowerCase().includes(q) ||
            (channel.username?.toLowerCase().includes(q) ?? false) ||
            channel.providerName.toLowerCase().includes(q)
        );
    return [...filtered].sort((a, b) => {
      const countDiff = (channelPostCounts.get(b.id) ?? 0) - (channelPostCounts.get(a.id) ?? 0);
      return countDiff || a.name.localeCompare(b.name);
    });
  }, [channels, channelQuery, channelPostCounts]);

  const selectedChannel =
    channelFilter === 'all' ? null : channels.find((channel) => channel.id === channelFilter);

  const visiblePosts = useMemo(() => {
    if (channelFilter === 'all') {
      return taggedPosts;
    }
    return taggedPosts.filter((post) => post.channel.id === channelFilter);
  }, [taggedPosts, channelFilter]);

  function clearFilters() {
    setTagId(null);
    setChannelFilter('all');
  }

  function showTheme(theme: CampaignThemeItem) {
    if (!theme.tagId) return;
    setTagId(theme.tagId);
    setChannelFilter('all');
    show({ view: 'month', day: dayjs(`${theme.month}-01`) });
  }

  function pickChannel(id: string) {
    setChannelFilter(id);
    setChannelMenuOpen(false);
  }

  function openPost(post: PostListItem) {
    if (post.state === 'published') {
      if (post.releaseUrl) {
        window.open(post.releaseUrl, '_blank', 'noopener,noreferrer');
      }
      return;
    }
    if (!canChangePost(rights, post.state)) {
      setViewed(post.group);
      return;
    }
    setComposer({ open: true, group: post.group });
  }

  /** The composer opens with a copy; saving it makes a new post. */
  function duplicatePost(group: string) {
    setViewed(null);
    closeLinked();
    setComposer({ open: true, group: null, copyFrom: group });
  }

  function createAt(date: Dayjs) {
    if (!canDraft) {
      return;
    }
    setComposer({ open: true, group: null, defaultDate: toDateTimeLocal(date.toDate()) });
  }

  /** A new post on the day the files were dropped on. Nothing is saved yet. */
  function createWithFiles(files: File[], date: Dayjs) {
    setActionError(null);
    setComposer({
      open: true,
      group: null,
      defaultDate: toDateTimeLocal(date.toDate()),
      initialFiles: files,
    });
  }

  // Files that miss a day would otherwise open in the browser, in place of the calendar.
  const draggingFiles = useFileDrop({
    area: pageRef,
    enabled: canDraft && !composer.open,
    paste: false,
    onFiles: () =>
      setActionError(
        view === 'list'
          ? 'Open the week or month to drop files on a day.'
          : 'Drop the files on a day that is not over yet.'
      ),
  });

  function seedFromOccasion(seed: OccasionSeed) {
    if (!canDraft) {
      return;
    }
    // Schedule around mid-morning on the occasion day; topic becomes the draft body.
    const defaultDate = toDateTimeLocal(dayjs(seed.occasionDate).hour(10).minute(0).toDate());
    setComposer({
      open: true,
      group: null,
      defaultDate,
      initialItems: [{ content: seed.topic, media: [] }],
    });
  }

  async function movePost(post: DraggedPost, date: Dayjs) {
    if (!canDraft) {
      return;
    }
    if (date.isSame(dayjs(post.publishDate))) {
      return;
    }
    if (date.isBefore(dayjs())) {
      setActionError('Posts can only be moved to a future time.');
      return;
    }

    setActionError(null);
    try {
      await reschedulePost(post.group, date.toDate());
      await revalidatePosts();
    } catch (moveError) {
      setActionError(moveError instanceof Error ? moveError.message : 'Could not move the post');
    }
  }

  async function deletePost(post: PostListItem) {
    if (!canChangePost(rights, post.state)) {
      return;
    }
    setActionError(null);
    try {
      const { posts: all } = await fetchPostGroup(post.group);
      if (!window.confirm(deletePostQuestion(all.map((entry) => entry.channel)))) {
        return;
      }
      await deletePostGroup(post.group);
      await revalidatePosts();
    } catch (deleteError) {
      setActionError(
        deleteError instanceof Error ? deleteError.message : 'Could not delete the post'
      );
    }
  }

  const hiddenByFilter =
    posts && visiblePosts.length === 0 && (tagFilterId !== null || channelFilter !== 'all');

  const gridProps = {
    posts: visiblePosts,
    onOpen: openPost,
    onDuplicate: canDraft ? (post: PostListItem) => duplicatePost(post.group) : undefined,
    onDelete: canDraft ? deletePost : undefined,
    onMove: canDraft ? movePost : undefined,
    onCreate: canDraft ? createAt : undefined,
    onDropFiles: canDraft ? createWithFiles : undefined,
    canChange: (post: PostListItem) => canChangePost(rights, post.state),
  };

  return (
    <div ref={pageRef} className="space-y-4">
      {toast && <SuccessToast message={toast} />}
      {draggingFiles && view !== 'list' && (
        <p
          role="status"
          className="bg-primary text-primary-foreground pointer-events-none fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-full px-5 py-2.5 text-sm font-semibold shadow-xl"
        >
          Drop the files on a day to make a post
        </p>
      )}

      <div className="border-border bg-surface flex flex-wrap items-center gap-3 rounded-xl border p-2">
        <div
          role="tablist"
          aria-label="Calendar view"
          className="bg-surface-muted flex gap-1 rounded-lg p-1"
        >
          {CALENDAR_VIEWS.map((value) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={view === value}
              onClick={() => show({ view: value })}
              className={cn(
                'rounded-md px-3 py-1.5 text-sm font-medium transition',
                view === value
                  ? 'bg-primary text-primary-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {CALENDAR_VIEW_LABELS[value]}
            </button>
          ))}
        </div>

        {view !== 'list' && (
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" onClick={() => show({ day: dayjs() })}>
              Today
            </Button>
            <div className="border-border flex items-center overflow-hidden rounded-lg border">
              <button
                type="button"
                onClick={() => show({ day: shiftCursor(view, cursor, -1) })}
                aria-label="Previous"
                className="text-muted-foreground hover:bg-surface-muted hover:text-foreground p-1.5 transition"
              >
                <ChevronLeft className="size-4" />
              </button>
              <button
                type="button"
                onClick={() => show({ day: shiftCursor(view, cursor, 1) })}
                aria-label="Next"
                className="border-border text-muted-foreground hover:bg-surface-muted hover:text-foreground border-l p-1.5 transition"
              >
                <ChevronRight className="size-4" />
              </button>
            </div>
            <h2 className="ml-1 text-base font-semibold" aria-live="polite">
              {formatRangeLabel(view, cursor)}
            </h2>
            {isLoading && <span className="text-muted-foreground ml-2 text-xs">Loading…</span>}
          </div>
        )}

        {view !== 'list' && (
          <div
            className="relative w-full min-w-[260px] sm:w-[320px] sm:flex-none"
            ref={channelPickerRef}
          >
            <button
              type="button"
              onClick={() => {
                setChannelMenuOpen((open) => !open);
                setChannelQuery('');
              }}
              aria-expanded={channelMenuOpen}
              aria-haspopup="listbox"
              aria-label="Filter calendar by channel"
              className={cn(
                'border-border bg-surface-muted/50 hover:border-primary/40 flex h-11 w-full items-center gap-2.5 rounded-xl border px-3 text-left transition',
                channelMenuOpen && 'border-primary ring-primary/25 ring-2'
              )}
            >
              {selectedChannel ? (
                <span className="relative shrink-0">
                  <ChannelAvatar
                    name={selectedChannel.name}
                    picture={selectedChannel.picture}
                    size="xs"
                  />
                  <ProviderMark
                    identifier={selectedChannel.providerIdentifier}
                    name={selectedChannel.providerName}
                    size="sm"
                    className="ring-surface absolute -right-0.5 -bottom-0.5 size-3 ring-1"
                  />
                </span>
              ) : (
                <span className="bg-primary/15 text-primary flex size-7 shrink-0 items-center justify-center rounded-full">
                  <Search className="size-3.5" />
                </span>
              )}
              <span className="min-w-0 flex-1">
                <span className="text-muted-foreground block text-[10px] font-semibold tracking-wide uppercase">
                  Posts by channel
                </span>
                <span className="block truncate text-sm font-medium">
                  {selectedChannel?.name ?? 'All channels'}
                </span>
              </span>
              <span className="bg-primary/15 text-primary shrink-0 rounded-md px-2 py-0.5 text-xs font-semibold tabular-nums">
                {channelFilter === 'all'
                  ? totalPostsInRange
                  : (channelPostCounts.get(channelFilter) ?? 0)}
              </span>
            </button>

            {channelMenuOpen && (
              <div className="border-border bg-surface absolute top-full right-0 left-0 z-30 mt-1.5 overflow-hidden rounded-xl border shadow-lg">
                <div className="border-border flex items-center gap-2 border-b px-3 py-2">
                  <Search className="text-muted-foreground size-4 shrink-0" />
                  <input
                    type="search"
                    autoFocus
                    value={channelQuery}
                    onChange={(event) => setChannelQuery(event.target.value)}
                    placeholder="Search channels…"
                    aria-label="Search channels"
                    className="placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent text-sm outline-none"
                  />
                </div>
                <ul role="listbox" className="max-h-72 overflow-y-auto py-1">
                  <li>
                    <button
                      type="button"
                      role="option"
                      aria-selected={channelFilter === 'all'}
                      onClick={() => pickChannel('all')}
                      className={cn(
                        'hover:bg-surface-muted flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-sm',
                        channelFilter === 'all' && 'bg-primary/10 text-primary font-semibold'
                      )}
                    >
                      <span className="bg-primary/15 text-primary flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-bold">
                        A
                      </span>
                      <span className="min-w-0 flex-1 truncate">All channels</span>
                      <span className="bg-surface-muted text-muted-foreground shrink-0 rounded-md px-2 py-0.5 text-xs font-semibold tabular-nums">
                        {totalPostsInRange} post{totalPostsInRange === 1 ? '' : 's'}
                      </span>
                    </button>
                  </li>
                  {channelOptions.map((channel) => {
                    const count = channelPostCounts.get(channel.id) ?? 0;
                    return (
                      <li key={channel.id}>
                        <button
                          type="button"
                          role="option"
                          aria-selected={channelFilter === channel.id}
                          onClick={() => pickChannel(channel.id)}
                          className={cn(
                            'hover:bg-surface-muted flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-sm',
                            channelFilter === channel.id &&
                              'bg-primary/10 text-primary font-semibold'
                          )}
                        >
                          <span className="relative shrink-0">
                            <ChannelAvatar
                              name={channel.name}
                              picture={channel.picture}
                              size="xs"
                            />
                            <ProviderMark
                              identifier={channel.providerIdentifier}
                              name={channel.providerName}
                              size="sm"
                              className="ring-surface absolute -right-0.5 -bottom-0.5 size-3 ring-1"
                            />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate">{channel.name}</span>
                            <span className="text-muted-foreground block truncate text-xs font-normal">
                              {channel.providerName}
                            </span>
                          </span>
                          <span
                            className={cn(
                              'shrink-0 rounded-md px-2 py-0.5 text-xs font-semibold tabular-nums',
                              count > 0
                                ? 'bg-primary/15 text-primary'
                                : 'bg-surface-muted text-muted-foreground'
                            )}
                          >
                            {count} post{count === 1 ? '' : 's'}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                  {channelOptions.length === 0 && (
                    <li className="text-muted-foreground px-3 py-3 text-sm">No channels match.</li>
                  )}
                </ul>
              </div>
            )}
          </div>
        )}

        {tagOptions.length > 0 && (
          <select
            aria-label="Filter calendar by tag"
            value={tagFilterId ?? ''}
            onChange={(event) => setTagId(event.target.value || null)}
            className="border-border bg-surface h-11 max-w-52 rounded-xl border px-3 text-sm"
          >
            <option value="">All tags</option>
            {tagOptions.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        )}

        <div className="ml-auto flex flex-wrap items-center gap-4">
          <div className="text-muted-foreground hidden items-center gap-3 text-xs lg:flex">
            {LEGEND.map((status) => (
              <span key={status} className="flex items-center gap-1.5">
                <span className={cn('size-2 rounded-full', POST_STATUS[status].fill)} />
                {POST_STATUS[status].label}
              </span>
            ))}
          </div>
          {client && (
            <DocumentsButton
              clientId={client.id}
              clientName={client.name}
              open={documentsOpen || (linksDocuments && isLinkedClient)}
              onOpen={() => setDocumentsOpen(true)}
              onClose={closeDocuments}
            />
          )}
          {canDraft ? (
            <>
              {campaigns && (
                <Button variant="secondary" onClick={() => setCampaign({})}>
                  <Megaphone className="size-4" />
                  Campaign theme
                </Button>
              )}
              <Button variant="secondary" onClick={() => setCsvImportOpen(true)}>
                <FileSpreadsheet className="size-4" />
                Import CSV
              </Button>
              <Button onClick={() => setComposer({ open: true, group: null })}>
                <Plus className="size-4" />
                Create post
              </Button>
            </>
          ) : null}
          {rightsHint && <p className="text-muted-foreground text-xs">{rightsHint}</p>}
        </div>
      </div>

      {canDraft && client && <ClientApprovalLine clientId={client.id} clientName={client.name} />}

      {linkedGroup && (linkedError || (!isLinkedClient && !mustSwitch)) && (
        <p role="alert" className="text-danger text-sm">
          This post cannot be opened. It may have been deleted, or it belongs to a client you do not
          work for.
        </p>
      )}
      {linksDocuments && !isLinkedClient && !mustSwitch && (
        <p role="alert" className="text-danger text-sm">
          These documents cannot be opened. They belong to a client you do not work for.
        </p>
      )}

      {(actionError || (error && view !== 'list')) && (
        <div
          role="alert"
          className="border-danger/40 bg-danger/10 text-danger rounded-lg border p-3 text-sm"
        >
          {actionError ?? (error instanceof Error ? error.message : 'Could not load posts')}
        </div>
      )}

      {campaigns && (
        <CampaignThemeBar
          data={campaigns}
          shownTagId={tagFilterId}
          onOpen={(month) => setCampaign({ month })}
          onShow={showTheme}
        />
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_17.5rem]">
        <div className="min-w-0">
          {view !== 'list' && hiddenByFilter && (
            <p
              role="status"
              className="border-border bg-surface mb-3 flex flex-wrap items-center gap-3 rounded-xl border px-4 py-2.5 text-sm"
            >
              No posts match.
              <Button variant="secondary" size="sm" onClick={clearFilters}>
                Clear filters
              </Button>
            </p>
          )}
          {view === 'list' ? (
            <PostsList
              key={`${scopeKey}:${channelFilter}:${tagFilterId}`}
              client={client}
              channel={selectedChannel ?? null}
              onShowAllChannels={() => setChannelFilter('all')}
              tagId={tagFilterId}
              onClearFilters={clearFilters}
              onEdit={canDraft ? (group) => setComposer({ open: true, group }) : undefined}
              onDuplicate={canDraft ? duplicatePost : undefined}
            />
          ) : view === 'month' ? (
            <MonthView
              month={cursor}
              days={daysInRange(range)}
              onShowDay={(day) => show({ view: 'day', day })}
              {...gridProps}
            />
          ) : (
            <TimeGridView days={daysInRange(range)} {...gridProps} />
          )}
        </div>
        <UpcomingOccasions
          className="h-fit lg:sticky lg:top-4"
          compact
          onSelect={canDraft ? seedFromOccasion : undefined}
        />
      </div>

      <PostViewModal
        group={viewed ?? (linkedPost && !editsLinked ? linkedGroup : null)}
        onDuplicate={canDraft ? duplicatePost : undefined}
        onClose={() => {
          setViewed(null);
          closeLinked();
        }}
      />

      {canDraft ? (
        <>
          <PostComposer
            open={composer.open || Boolean(editsLinked)}
            group={composer.open ? composer.group : linkedGroup}
            copyFrom={composer.open ? composer.copyFrom : undefined}
            defaultDate={composer.open ? composer.defaultDate : undefined}
            initialItems={composer.open ? composer.initialItems : undefined}
            initialFiles={composer.open ? composer.initialFiles : undefined}
            onClose={() => {
              setComposer({ open: false });
              closeLinked();
            }}
            onSaved={() => {
              setComposer({ open: false });
              closeLinked();
              setToast('Added successfully');
              void revalidatePosts();
            }}
          />

          {campaign && campaignClient && campaigns && (
            <CampaignThemeDialog
              open
              clientId={campaignClient}
              clientName={clients.find((client) => client.id === campaignClient)?.name ?? 'client'}
              data={campaigns}
              initialMonth={campaign.month}
              onChanged={(next) => void mutateCampaigns(next, { revalidate: false })}
              onClose={() => setCampaign(null)}
            />
          )}

          <CsvImportDialog
            open={csvImportOpen}
            onClose={() => setCsvImportOpen(false)}
            onImported={(result) => {
              setToast(csvImportSuccessText(result));
              void revalidatePosts();
            }}
          />
        </>
      ) : null}
    </div>
  );
}

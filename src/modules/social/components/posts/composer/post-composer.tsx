'use client';

import { Calendar, ChevronDown, Clock, Repeat, Sparkles, Tag } from 'lucide-react';
import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import { Modal } from '@/shared/components/ui/modal';
import { cn } from '@/shared/lib/cn';
import { AI_PROMPT_MAX_LENGTH } from '../../../config/ai';
import {
  optionsForProvider,
  withoutLostTags,
  type ChannelOptions,
} from '../../../config/channel-options';
import { isOtherKind, preferPages, supportsFirstComment } from '../../../config/channel-traits';
import { DEFAULT_MEDIA_FORMAT } from '../../../config/media';
import {
  POST_CONTENT_MAX_LENGTH,
  POST_MAX_MEDIA,
  POST_MAX_THREAD_ITEMS,
  RECURRENCE_RULE_LABELS,
  type PostSaveType,
} from '../../../config/posts';
import { useAiStatus } from '../../../hooks/use-ai-status';
import { useBestTimes } from '../../../hooks/use-best-times';
import { useChannels } from '../../../hooks/use-channels';
import { usePostRights } from '../../../hooks/use-client-rights';
import { useClientScope } from '../../../hooks/use-client-scope';
import { useFileDrop } from '../../../hooks/use-file-drop';
import { usePostGroup } from '../../../hooks/use-posts';
import { useHashtagGroups, useSignatures } from '../../../hooks/use-settings';
import { generatePosts, splitIntoThread } from '../../../lib/ai.client';
import { documentsAddedText } from '../../../lib/client-documents.client';
import { fetchGoogleSheetsContent } from '../../../lib/google-sheets.client';
import { copyOfPost } from '../../../lib/post-copy';
import {
  nextPostSlot,
  nextSlotDateTimeLocal,
  savePost,
  toDateTimeLocal,
} from '../../../lib/posts.client';
import { mediaInput, toPostMedia, withPostFormat } from '../../../lib/post-media';
import { tagsAfterMediaChange } from '../../../lib/tag-pins';
import type { CaptionTonePresetId } from '../../../server/ai/presets';
import { contentKey } from '../../../server/posts/draft-approval';
import type { AvailableProvider, ChannelItem } from '../../../types/integration';
import type { MediaItem } from '../../../types/media';
import type { PostGroup, PostMedia } from '../../../types/post';
import type { SignatureItem, TemplateItem } from '../../../types/settings';
import { CaptionTonePicker } from '../../ai/caption-tone-picker';
import { ProviderMark } from '../../channels/provider-mark';
import { DocumentsTray } from '../../documents/documents-tray';
import { DropOverlay } from '../../upload/drop-overlay';
import { ClientNotesList } from '../client-notes-list';
import { PostChanges } from '../post-changes';
import { ChannelOptionsArea, type OptionsByChannel } from './channel-options';
import { ChannelSelector, relatedChannels } from './channel-selector';
import {
  CLOSE_QUESTION,
  composerChanged,
  mayCloseComposer,
  type ComposerContent,
} from './composer-changes';
import { HashtagSelect } from './hashtag-select';
import { MediaTray } from './media-tray';
import { PostHelper } from './post-helper';
import { PostPreview } from './post-preview';
import { firstProblem, PublishChecks } from './publish-checks';
import {
  RecurrencePicker,
  recurrenceDraftToPayload,
  toRecurrenceDraft,
  type RecurrenceDraft,
} from './recurrence-picker';
import { saveProblem } from './save-problem';
import { SignatureSelect } from './signature-select';
import { TagPicker } from './tag-picker';
import { TemplateBar } from './template-bar';
import { ThreadItemEditor, type ThreadItemDraft } from './thread-item-editor';
import { UnfinishedFields } from './unfinished-fields';
import { UtmShortLink } from './utm-short-link';

function initialFirstComment(posts: PostGroup['posts'] | undefined): string {
  if (!posts?.length) return '';
  const ig = posts.find((post) => post.channel.providerIdentifier === 'instagram');
  if (ig?.firstComment) return ig.firstComment;
  return posts.find((post) => post.firstComment)?.firstComment ?? '';
}

export interface ComposerInitialItem {
  content: string;
  media: PostMedia[];
}

interface PostComposerProps {
  open: boolean;
  /** Group id of the post being edited, or null to create a new post. */
  group: string | null;
  /** Group id of the post a new post is filled with. That post itself stays as it is. */
  copyFrom?: string;
  /** Pre-filled publish date for new posts (datetime-local value). */
  defaultDate?: string;
  /** Pre-filled thread for new posts, e.g. a variation from the AI Studio. */
  initialItems?: ComposerInitialItem[];
  /** Files for a new post, e.g. dropped on a day of the calendar. They open in the tray. */
  initialFiles?: File[];
  onClose: () => void;
  onSaved: () => void;
}

function emptyItem(): ThreadItemDraft {
  return { key: crypto.randomUUID(), content: '', media: [], delay: 0 };
}

function toDraft(item: ComposerInitialItem): ThreadItemDraft {
  return { ...item, key: crypto.randomUUID(), delay: 0 };
}

function withSignature(item: ThreadItemDraft, signature: string): ThreadItemDraft {
  return { ...item, content: `${item.content.trimEnd()}\n\n${signature}` };
}

function toggle(ids: string[], id: string): string[] {
  return ids.includes(id) ? ids.filter((entry) => entry !== id) : [...ids, id];
}

/** The picked time; without one the post goes out now. */
function toSaveDate(date: string): string {
  return new Date(date || Date.now()).toISOString();
}

export function PostComposer({
  open,
  group,
  copyFrom,
  defaultDate,
  initialItems,
  initialFiles,
  onClose,
  onSaved,
}: PostComposerProps) {
  const source = group ?? copyFrom ?? null;
  const { data: channelsData, error: channelsError } = useChannels();
  const { data: groupData, error: groupError } = usePostGroup(open ? source : null);
  // Signatures are optional: if they fail to load the composer still opens.
  const { data: signatures, error: signaturesError } = useSignatures();
  const loadError = channelsError ?? groupError;
  const formRef = useRef<ComposerHandle>(null);
  const mayClose = () => formRef.current?.mayClose() ?? true;
  const title = group ? 'Edit post' : copyFrom ? 'Duplicate post' : 'Create Post';

  return (
    <Modal open={open} size="xl" title={title} onClose={onClose} mayClose={mayClose}>
      {!open ? null : loadError ? (
        <p className="text-danger text-sm">
          {loadError instanceof Error ? loadError.message : 'Could not load the post'}
        </p>
      ) : !channelsData || (source && !groupData) || (!signatures && !signaturesError) ? (
        <p className="text-muted-foreground text-sm">Loading…</p>
      ) : (
        <ComposerForm
          ref={formRef}
          key={
            source ?? `new:${defaultDate ?? ''}:${initialItems?.[0]?.content?.slice(0, 64) ?? ''}`
          }
          group={group}
          initial={groupData && !group ? copyOfPost(groupData) : groupData}
          defaultDate={defaultDate}
          initialItems={initialItems}
          initialFiles={initialFiles}
          channels={channelsData.channels}
          providers={channelsData.providers}
          signatures={signatures ?? []}
          onCancel={() => {
            if (mayClose()) onClose();
          }}
          onSaved={onSaved}
        />
      )}
    </Modal>
  );
}

/** Asked by the dialog around the form before it closes. */
interface ComposerHandle {
  mayClose: () => boolean;
}

interface ComposerFormProps {
  ref: Ref<ComposerHandle>;
  group: string | null;
  initial?: PostGroup;
  defaultDate?: string;
  initialItems?: ComposerInitialItem[];
  initialFiles?: File[];
  channels: ChannelItem[];
  providers: AvailableProvider[];
  signatures: SignatureItem[];
  onCancel: () => void;
  onSaved: () => void;
}

function ComposerForm({
  ref,
  group,
  initial,
  defaultDate,
  initialItems,
  initialFiles,
  channels,
  providers,
  signatures,
  onCancel,
  onSaved,
}: ComposerFormProps) {
  const { canPublish } = usePostRights();
  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    (initial?.posts ?? [])
      .map((post) => post.channel.id)
      .filter((id) => channels.some((channel) => channel.id === id))
  );
  // The composer edits one shared thread for every selected channel.
  const [items, setItems] = useState<ThreadItemDraft[]>(() => {
    if (initial?.posts[0]) {
      return initial.posts[0].values.map((value) => ({ ...value, key: crypto.randomUUID() }));
    }
    const [first, ...rest] = initialItems?.length ? initialItems.map(toDraft) : [emptyItem()];
    const autoSignature = signatures.find((signature) => signature.autoAdd);
    return [autoSignature ? withSignature(first, autoSignature.content) : first, ...rest];
  });
  const [tagIds, setTagIds] = useState<string[]>(() => initial?.tags.map((tag) => tag.id) ?? []);
  // Optional: if hashtag groups fail to load the composer still works.
  const { data: hashtagGroups } = useHashtagGroups();
  const [firstComment, setFirstComment] = useState(() => initialFirstComment(initial?.posts));
  const [options, setOptions] = useState<OptionsByChannel>(() =>
    Object.fromEntries((initial?.posts ?? []).map((post) => [post.channel.id, post.options]))
  );
  const [recurrence, setRecurrence] = useState<RecurrenceDraft>(() =>
    toRecurrenceDraft(initial?.recurrence)
  );
  const [tagsOpen, setTagsOpen] = useState(false);
  const [recurrenceOpen, setRecurrenceOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [date, setDate] = useState(() => {
    if (!initial) return defaultDate ?? nextPostSlot();
    return initial.publishDate ? toDateTimeLocal(initial.publishDate) : '';
  });
  const [saving, setSaving] = useState<PostSaveType | null>(null);
  const [splitting, setSplitting] = useState(false);
  const [aiDraftOpen, setAiDraftOpen] = useState(false);
  const [aiIdea, setAiIdea] = useState('');
  const [tonePresetId, setTonePresetId] = useState<CaptionTonePresetId | null>(null);
  const [generatingAi, setGeneratingAi] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [videoLengths, setVideoLengths] = useState<Record<string, number>>({});
  // Only read when somebody saves, so nothing has to be drawn again for it.
  const unfinished = useRef(new Map<string, string>());
  const reportUnfinished = useCallback((field: string, fieldProblem: string | null) => {
    if (fieldProblem) unfinished.current.set(field, fieldProblem);
    else unfinished.current.delete(field);
  }, []);
  const content: ComposerContent = {
    selectedIds,
    items,
    tagIds,
    firstComment,
    options,
    recurrence,
    date,
  };
  const [opened] = useState(content);
  const area = useRef<HTMLDivElement>(null);
  /** Files for one item of the thread, in the upload tray on top of the composer. */
  const [tray, setTray] = useState<{ key: string; files: File[] } | null>(null);
  const [trayCaption, setTrayCaption] = useState('');
  /**
   * PDFs cannot be a post, but the client can approve them as documents. They wait here until it is
   * known which client that is.
   */
  const [pdfs, setPdfs] = useState<File[] | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { clients, scopeKey } = useClientScope();
  // Not in the first render: of two dialogs that come together the inner one would open first, and
  // then lie under the composer.
  useEffect(() => {
    if (!initialFiles?.length) return;
    const timer = setTimeout(() => setTray({ key: opened.items[0].key, files: initialFiles }));
    return () => clearTimeout(timer);
  }, [initialFiles, opened]);

  const { data: aiStatus } = useAiStatus();
  const busy = saving !== null || splitting || generatingAi;
  const lastSheetAutoContentRef = useRef<string | null>(null);
  useImperativeHandle(ref, () => ({
    mayClose: () =>
      mayCloseComposer(
        {
          saving: saving !== null,
          changed:
            composerChanged(opened, content, lastSheetAutoContentRef.current) ||
            Boolean(aiIdea.trim() && aiIdea !== items[0]?.content),
        },
        () => window.confirm(CLOSE_QUESTION)
      ),
  }));
  const skipSheetAuto = Boolean(initial || initialItems?.length);
  const bestTimesChannelId = selectedIds[0] ?? null;
  const { data: bestTimes } = useBestTimes(bestTimesChannelId);
  const suggestedSlot = bestTimes?.suggested[0] ?? null;

  const maxLengthByProvider = new Map(
    providers.map((provider) => [provider.identifier, provider.maxLength])
  );
  const selectedChannels = channels.filter((channel) => selectedIds.includes(channel.id));
  const selectedLimits = selectedChannels
    .map((channel) => maxLengthByProvider.get(channel.providerIdentifier))
    .filter((limit): limit is number => limit !== undefined);
  const maxLength = selectedLimits.length ? Math.min(...selectedLimits) : null;
  const channelLimits = selectedChannels.flatMap((channel) => {
    const limit = maxLengthByProvider.get(channel.providerIdentifier);
    if (limit === undefined) {
      return [];
    }
    return [
      {
        id: channel.id,
        name: channel.name,
        providerIdentifier: channel.providerIdentifier,
        providerName: channel.providerName,
        maxLength: limit,
      },
    ];
  });
  const settingsChannel = selectedChannels.length === 1 ? selectedChannels[0] : null;
  const showsFirstComment = selectedChannels.some((channel) =>
    supportsFirstComment(channel.providerIdentifier)
  );
  const hasInstagram = selectedChannels.some(
    (channel) => channel.providerIdentifier === 'instagram'
  );

  // Whatever took a picture out of the post, the people on it went with it.
  const mainMediaIds = items[0]?.media.map((media) => media.id) ?? [];
  const optionsHere: OptionsByChannel = Object.fromEntries(
    Object.entries(options).map(([id, value]) => [id, withoutLostTags(value, mainMediaIds)])
  );

  function commentFor(channelId: string): string {
    const channel = channels.find((entry) => entry.id === channelId);
    return channel && supportsFirstComment(channel.providerIdentifier) ? firstComment : '';
  }

  function optionsFor(channelId: string): ChannelOptions | undefined {
    const channel = channels.find((entry) => entry.id === channelId);
    return channel && optionsForProvider(optionsHere[channelId], channel.providerIdentifier);
  }

  // The same rules the server checks, plus the length of a video, which only the browser knows.
  const checkedItems = items.map((item) => ({
    content: item.content,
    media: withPostFormat(item.media).map((media) => ({
      ...media,
      durationSeconds: videoLengths[media.id],
    })),
  }));
  const checkedChannels = selectedChannels.map((channel) => ({
    ...channel,
    options: optionsFor(channel.id),
  }));
  const problem = firstProblem(checkedChannels, checkedItems);
  const clientIds = new Set(selectedChannels.map((channel) => channel.customer?.id ?? null));
  const postClientId = clientIds.size === 1 ? [...clientIds][0] : null;

  const documentsClient = clients.find((client) => client.id === (postClientId ?? scopeKey));

  const trayItem = items.find((item) => item.key === tray?.key);
  const dropping = useFileDrop({
    area,
    enabled: !busy && !tray && !(pdfs && documentsClient),
    onFiles: (files, target) =>
      openTray(
        target?.closest<HTMLElement>('[data-post-item]')?.dataset.postItem ?? items[0].key,
        files
      ),
  });

  function openTray(key: string, files: File[]) {
    setNotice(null);
    setTrayCaption('');
    setTray({ key, files });
  }

  function addToItem(key: string, media: MediaItem[]) {
    const caption = trayCaption.trim();
    setItems((current) =>
      current.map((item) => {
        if (item.key !== key) return item;
        const added = media
          .filter((entry) => !item.media.some((existing) => existing.id === entry.id))
          .map((entry) => toPostMedia(entry, DEFAULT_MEDIA_FORMAT));
        return {
          ...item,
          content: item.content.trim() ? item.content : caption,
          media: withPostFormat([...item.media, ...added]),
        };
      })
    );
  }

  function openDocuments(files: File[]) {
    setNotice(null);
    setPdfs(files);
  }

  // The server decides the same way: what is agreed stays agreed until the client would see
  // something else, so not when only the date changes.
  const approvingChannel = selectedChannels.find((channel) => channel.clientApproval);
  const keepsApproval =
    initial?.agreed &&
    contentKey(
      initial.posts.map((post) => ({
        integrationId: post.channel.id,
        firstComment: post.firstComment,
        values: post.values,
        options: post.options,
      }))
    ) ===
      contentKey(
        selectedIds.map((integrationId) => ({
          integrationId,
          firstComment: commentFor(integrationId),
          values: items,
          options: optionsFor(integrationId),
        }))
      );
  const asksClient = approvingChannel !== undefined && !keepsApproval;

  function toggleChannel(id: string) {
    setSelectedIds((current) => {
      const channel = channels.find((entry) => entry.id === id);
      if (!channel) {
        return toggle(current, id);
      }

      // Already selected → remove only this channel (cross / second click).
      if (current.includes(id)) {
        return current.filter((entryId) => entryId !== id);
      }

      // Selecting one channel also selects its Instagram / Facebook / LinkedIn / etc.
      // Never a LinkedIn page next to a profile that is picked already, or the other way round;
      // that takes a click on the other one too.
      const picked = [channel, ...channels.filter((entry) => current.includes(entry.id))];
      const related = relatedChannels(channels, channel).filter(
        (entry) =>
          !entry.disabled &&
          !entry.refreshNeeded &&
          (entry.id === id || !picked.some((other) => isOtherKind(entry, other)))
      );
      return [...new Set([...current, ...preferPages(related).map((entry) => entry.id)])];
    });
  }

  function updateItem(updated: ThreadItemDraft) {
    const [main] = items;
    if (main?.key === updated.key && main.media !== updated.media) {
      setOptions((current) =>
        Object.fromEntries(
          Object.entries(current).map(([id, value]) => {
            const tags = value?.instagram?.userTags;
            if (!tags) return [id, value];
            const userTags = tagsAfterMediaChange(tags, main.media, updated.media);
            return [id, { ...value, instagram: { ...value.instagram, userTags } }];
          })
        )
      );
    }
    setItems((current) => current.map((item) => (item.key === updated.key ? updated : item)));
  }

  // Auto-fill the first post body from Google Sheets when the schedule date changes.
  useEffect(() => {
    if (skipSheetAuto || !date) return;
    const day = date.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return;

    let cancelled = false;
    fetchGoogleSheetsContent(day)
      .then((match) => {
        if (cancelled || !match.row?.content.trim()) return;
        const content = match.row.content.trim();
        setItems((current) => {
          const [first, ...rest] = current;
          if (!first) return current;
          const currentText = first.content.trim();
          const previousAuto = lastSheetAutoContentRef.current;
          if (currentText && previousAuto === null) {
            return current;
          }
          if (currentText && previousAuto !== null && currentText !== previousAuto) {
            return current;
          }
          lastSheetAutoContentRef.current = content;
          return [{ ...first, content }, ...rest];
        });
      })
      .catch(() => {
        // Sheets not connected — ignore silently in composer.
      });

    return () => {
      cancelled = true;
    };
  }, [date, skipSheetAuto]);

  function moveItem(from: number, to: number) {
    setItems((current) => {
      if (to < 0 || to >= current.length) {
        return current;
      }
      const next = [...current];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
  }

  /** The alt text is saved with this post. The library and other posts keep theirs. */
  function setAlt(mediaId: string, alt: string) {
    setItems((current) =>
      current.map((item) => ({
        ...item,
        media: item.media.map((entry) => (entry.id === mediaId ? { ...entry, alt } : entry)),
      }))
    );
  }

  function insertSignature(signature: string) {
    setItems(([first, ...rest]) => [withSignature(first, signature), ...rest]);
  }

  function insertHashtags(hashtags: string) {
    setItems(([first, ...rest]) => {
      if (!first) return [{ ...emptyItem(), content: hashtags }, ...rest];
      const content = first.content.trim() ? `${first.content.trimEnd()}\n\n${hashtags}` : hashtags;
      return [{ ...first, content }, ...rest];
    });
  }

  function insertShortLink(shortUrl: string) {
    setItems(([first, ...rest]) => {
      if (!first) return [{ ...emptyItem(), content: shortUrl }, ...rest];
      const content = first.content.trim() ? `${first.content.trimEnd()}\n${shortUrl}` : shortUrl;
      return [{ ...first, content }, ...rest];
    });
  }

  // Channels or media removed since the template was saved are simply left out.
  function applyTemplate(template: TemplateItem) {
    const { content } = template;
    setSelectedIds(
      content.integrationIds.filter((id) => channels.some((channel) => channel.id === id))
    );
    setTagIds(content.tagIds);
    if (content.values.length > 0) {
      setItems(content.values.map(toDraft));
    }
    setError(null);
  }

  // The media of the original post stays on the first item of the thread.
  async function splitWithAi() {
    if (maxLength === null) {
      setError('Select a channel first so the AI knows the length limit');
      return;
    }

    const [first] = items;
    setError(null);
    setSplitting(true);
    try {
      const { posts } = await splitIntoThread({ content: first.content, maxLength });
      setItems(
        posts.map((content, index) => toDraft({ content, media: index === 0 ? first.media : [] }))
      );
    } catch (splitError) {
      setError(splitError instanceof Error ? splitError.message : 'Could not split the post');
    } finally {
      setSplitting(false);
    }
  }

  async function writeWithAi() {
    const idea = aiIdea.trim() || items[0]?.content.trim();
    if (!idea) {
      setError('Describe what the post should be about');
      return;
    }
    setError(null);
    setGeneratingAi(true);
    try {
      const result = await generatePosts({
        content: idea,
        format: 'post',
        maxLength: maxLength ?? undefined,
        tonePresetId: tonePresetId ?? undefined,
      });
      const posts = result.variations[0] ?? [];
      const content = posts[0]?.trim();
      if (!content) {
        throw new Error('The AI did not return a usable post. Try again.');
      }
      setItems(([first, ...rest]) => [{ ...first, content }, ...rest]);
      setAiDraftOpen(false);
    } catch (writeError) {
      setError(writeError instanceof Error ? writeError.message : 'Could not write the post');
    } finally {
      setGeneratingAi(false);
    }
  }

  async function submit(type: PostSaveType) {
    const wrong = saveProblem({
      type,
      channels: selectedIds.length,
      date,
      unfinished: unfinished.current.values(),
      refused: problem,
    });
    setError(wrong);
    if (wrong) return;

    setSaving(type);
    try {
      await savePost(
        {
          type,
          date: toSaveDate(date),
          tagIds,
          recurrence: recurrenceDraftToPayload(recurrence),
          posts: selectedIds.map((integrationId) => ({
            integrationId,
            firstComment: commentFor(integrationId),
            options: optionsFor(integrationId) ?? null,
            values: items.map((item) => ({
              content: item.content,
              ...mediaInput(item.media),
              delay: item.delay,
            })),
          })),
        },
        group ?? undefined
      );
      onSaved();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Could not save the post');
      setSaving(null);
    }
  }

  if (channels.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        Connect a channel on the Channels page before creating posts.
      </p>
    );
  }

  return (
    <div ref={area} className="flex min-h-0 flex-col gap-4">
      <TemplateBar
        canApply={!group}
        current={{
          integrationIds: selectedIds,
          tagIds,
          values: items.map((item) => ({
            content: item.content,
            ...mediaInput(item.media),
          })),
        }}
        onApply={applyTemplate}
      />

      <ClientNotesList notes={initial?.clientNotes ?? []} />
      {group && initial?.clientNotes.some((note) => note.kind) && <PostChanges group={group} />}

      <div className="grid min-h-0 gap-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
        <div className="space-y-4">
          <ChannelSelector channels={channels} selectedIds={selectedIds} onToggle={toggleChannel} />

          <section className="space-y-3">
            <div className="relative space-y-3">
              {items.length > 1 && (
                <div
                  aria-hidden
                  className="bg-border absolute top-6 bottom-6 left-[1.15rem] w-px"
                />
              )}
              {items.map((item, index) => (
                <div key={item.key} className="relative">
                  {items.length > 1 && (
                    <span
                      aria-hidden
                      className="border-border bg-surface absolute top-5 left-3 z-10 size-2.5 -translate-x-1/2 rounded-full border-2"
                    />
                  )}
                  <div className={cn(items.length > 1 && 'pl-6')}>
                    <ThreadItemEditor
                      item={item}
                      index={index}
                      maxLength={maxLength}
                      channelLimits={channelLimits}
                      postDate={date}
                      clientId={postClientId}
                      canMoveUp={index > 0}
                      canMoveDown={index < items.length - 1}
                      onChange={updateItem}
                      onFiles={(files) => openTray(item.key, files)}
                      onPdfs={openDocuments}
                      onVideoLength={(mediaId, seconds) =>
                        setVideoLengths((current) => ({ ...current, [mediaId]: seconds }))
                      }
                      onAlt={setAlt}
                      onMoveUp={() => moveItem(index, index - 1)}
                      onMoveDown={() => moveItem(index, index + 1)}
                      onRemove={
                        index === 0
                          ? undefined
                          : () =>
                              setItems((current) =>
                                current.filter((entry) => entry.key !== item.key)
                              )
                      }
                    />
                  </div>
                </div>
              ))}
            </div>

            <Button
              variant="ai"
              className="w-full"
              onClick={() => setItems((current) => [...current, emptyItem()])}
              disabled={items.length >= POST_MAX_THREAD_ITEMS || splitting}
            >
              + Add comment / post
            </Button>

            <div className="flex flex-wrap gap-2">
              {aiStatus?.configured && (
                <Button
                  variant="ai"
                  size="sm"
                  onClick={() => {
                    setAiDraftOpen((open) => !open);
                    if (!aiIdea.trim() && items[0]?.content.trim()) {
                      setAiIdea(items[0].content);
                    }
                  }}
                  disabled={busy}
                >
                  <Sparkles className="size-3.5" />
                  {aiDraftOpen ? 'Hide AI draft' : 'Start from preset'}
                </Button>
              )}
              {aiStatus?.configured && items.length === 1 && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={splitWithAi}
                  disabled={busy || !items[0].content.trim()}
                >
                  {splitting ? 'Splitting…' : 'Split into thread with AI'}
                </Button>
              )}
              <SignatureSelect signatures={signatures} disabled={busy} onInsert={insertSignature} />
              <HashtagSelect
                groups={hashtagGroups ?? []}
                disabled={busy}
                onInsert={insertHashtags}
              />
              <UtmShortLink
                channels={selectedChannels}
                disabled={busy}
                onInsert={insertShortLink}
              />
            </div>

            {aiDraftOpen && aiStatus?.configured && (
              <div className="border-border bg-surface-muted/30 space-y-3 rounded-xl border p-3">
                <CaptionTonePicker
                  value={tonePresetId}
                  onChange={setTonePresetId}
                  disabled={generatingAi}
                />
                <textarea
                  value={aiIdea}
                  onChange={(event) => setAiIdea(event.target.value)}
                  maxLength={AI_PROMPT_MAX_LENGTH}
                  rows={3}
                  placeholder="Idea or festival topic — AI will draft the first post…"
                  aria-label="AI draft idea"
                  disabled={generatingAi}
                  className="border-border placeholder:text-muted-foreground block w-full resize-y rounded-lg border bg-transparent p-3 text-sm outline-none"
                />
                <Button
                  variant="ai"
                  size="sm"
                  onClick={() => void writeWithAi()}
                  disabled={generatingAi || (!aiIdea.trim() && !items[0]?.content.trim())}
                >
                  {generatingAi ? 'Writing…' : 'Generate into post'}
                </Button>
              </div>
            )}

            <PostHelper
              group={group}
              channels={selectedChannels}
              content={items[0].content}
              media={items[0].media}
              firstComment={firstComment}
              supportsFirstComment={showsFirstComment}
              disabled={busy}
              onContent={(content) =>
                setItems(([first, ...rest]) => [{ ...first, content }, ...rest])
              }
              onFirstComment={setFirstComment}
              onAlt={setAlt}
            />

            {showsFirstComment && (
              <label className="border-border bg-surface block space-y-1.5 rounded-lg border p-3">
                <span className="text-sm font-medium">
                  First comment{hasInstagram ? ' (Instagram hashtags)' : ''}
                </span>
                <textarea
                  value={firstComment}
                  onChange={(event) => setFirstComment(event.target.value)}
                  disabled={busy}
                  rows={3}
                  maxLength={POST_CONTENT_MAX_LENGTH}
                  placeholder={
                    hasInstagram
                      ? '#brand #campaign — posted as the first comment after publish'
                      : 'Posted as the first comment after the main post goes live'
                  }
                  className="border-border bg-background placeholder:text-muted-foreground focus-visible:ring-ring w-full resize-y rounded-md border px-3 py-2 text-sm outline-none focus-visible:ring-2"
                />
                <span className="text-muted-foreground block text-xs">
                  Facebook, Instagram, and LinkedIn only. Useful for keeping hashtags out of the
                  caption.
                </span>
              </label>
            )}

            <UnfinishedFields value={reportUnfinished}>
              <ChannelOptionsArea
                channels={selectedChannels}
                value={optionsHere}
                onChange={(id, next) => setOptions((current) => ({ ...current, [id]: next }))}
                media={items[0]?.media ?? []}
                disabled={busy}
              />
            </UnfinishedFields>
          </section>

          {settingsChannel && (
            <div>
              <button
                type="button"
                onClick={() => setSettingsOpen((open) => !open)}
                className="bg-primary text-primary-foreground flex w-full items-center gap-2 rounded-lg px-4 py-3 text-left text-sm font-medium"
              >
                <ProviderMark
                  identifier={settingsChannel.providerIdentifier}
                  name={settingsChannel.providerName}
                  size="sm"
                  className="size-5"
                />
                <span className="min-w-0 flex-1 truncate">{settingsChannel.name} Settings</span>
                <ChevronDown
                  className={cn('size-4 shrink-0 transition', settingsOpen && 'rotate-180')}
                />
              </button>
              {settingsOpen && (
                <div className="border-border mt-2 space-y-2 rounded-lg border px-3 py-2 text-xs">
                  <p className="text-muted-foreground">
                    Posts publish with this channel&apos;s connected account settings.
                  </p>
                  {supportsFirstComment(settingsChannel.providerIdentifier) && (
                    <label className="block space-y-1.5">
                      <span className="text-foreground font-medium">
                        {settingsChannel.providerIdentifier === 'instagram'
                          ? 'First comment (hashtags)'
                          : 'First comment'}
                      </span>
                      <textarea
                        value={firstComment}
                        onChange={(event) => setFirstComment(event.target.value)}
                        disabled={busy}
                        rows={3}
                        maxLength={POST_CONTENT_MAX_LENGTH}
                        placeholder="Optional comment posted right after publish"
                        className="border-border bg-background placeholder:text-muted-foreground focus-visible:ring-ring w-full resize-y rounded-md border px-3 py-2 text-sm outline-none focus-visible:ring-2"
                      />
                    </label>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        <PostPreview
          channels={channels}
          selectedIds={selectedIds}
          items={items}
          options={optionsHere}
          onSelectedIdsChange={setSelectedIds}
        />
      </div>

      {pdfs && !documentsClient && (
        <div
          role="status"
          className="border-warning/50 bg-warning/5 flex flex-wrap items-center gap-3 rounded-lg border p-3 text-sm"
        >
          <p className="min-w-0 flex-1 basis-60">
            Pick a channel of one client. Then{' '}
            {pdfs.length === 1 ? 'the PDF' : `the ${pdfs.length} PDFs`} can go to their documents.
          </p>
          <Button size="sm" variant="ghost" onClick={() => setPdfs(null)}>
            Leave out
          </Button>
        </div>
      )}
      {notice && (
        <p
          role="status"
          className="border-border bg-surface-muted/40 rounded-lg border p-3 text-sm"
        >
          {notice}
        </p>
      )}

      <PublishChecks channels={checkedChannels} items={checkedItems} />

      {error && (
        <div
          role="alert"
          className="border-danger/40 bg-danger/10 text-danger rounded-lg border p-3 text-sm"
        >
          {error}
        </div>
      )}

      {asksClient && (
        <p className="text-muted-foreground text-sm">
          {approvingChannel.customer?.name ?? 'This client'} approves posts first. This one goes out
          at the time you pick, once they say yes.
        </p>
      )}

      <div className="border-border flex flex-wrap items-center gap-2 border-t pt-4">
        <div className="relative">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setTagsOpen((open) => !open);
              setRecurrenceOpen(false);
            }}
            aria-expanded={tagsOpen}
          >
            <Tag className="size-3.5" />
            {tagIds.length > 0 ? `Tags (${tagIds.length})` : 'Add New Tag'}
            <ChevronDown className="size-3.5 opacity-70" />
          </Button>
          {tagsOpen && (
            <div className="border-border bg-surface absolute bottom-full left-0 z-20 mb-2 w-72 rounded-xl border p-3 shadow-lg">
              <TagPicker
                selectedIds={tagIds}
                onToggle={(id) => setTagIds((current) => toggle(current, id))}
              />
            </div>
          )}
        </div>

        <div className="relative">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setRecurrenceOpen((open) => !open);
              setTagsOpen(false);
            }}
            aria-expanded={recurrenceOpen}
          >
            <Repeat className="size-3.5" />
            {recurrence ? RECURRENCE_RULE_LABELS[recurrence.rule] : 'Repeat Post Every…'}
            <ChevronDown className="size-3.5 opacity-70" />
          </Button>
          {recurrenceOpen && (
            <div className="border-border bg-surface absolute bottom-full left-0 z-20 mb-2 w-80 rounded-xl border p-3 shadow-lg">
              <RecurrencePicker
                value={recurrence}
                onChange={(next) => {
                  setRecurrence(next);
                  if (next === null) setRecurrenceOpen(false);
                }}
              />
            </div>
          )}
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          {suggestedSlot ? (
            <Button
              variant="secondary"
              size="sm"
              type="button"
              title={`Based on ${bestTimes?.channelName ?? 'channel'} history`}
              onClick={() =>
                setDate(nextSlotDateTimeLocal(suggestedSlot.weekday, suggestedSlot.hour))
              }
              disabled={busy}
            >
              <Clock className="size-3.5" />
              Suggested: {suggestedSlot.label}
            </Button>
          ) : null}
          <label className="border-border bg-surface relative inline-flex h-10 items-center gap-2 rounded-lg border px-3 text-sm">
            <Calendar className="text-muted-foreground size-4 shrink-0" />
            <Input
              id="post-date"
              type="datetime-local"
              value={date}
              onChange={(event) => setDate(event.target.value)}
              className="h-auto border-0 bg-transparent p-0 shadow-none focus-visible:ring-0"
            />
          </label>
          <Button variant="ghost" size="sm" onClick={onCancel} disabled={saving !== null}>
            Cancel
          </Button>
          <Button
            variant={canPublish ? 'secondary' : 'primary'}
            onClick={() => submit('draft')}
            disabled={busy}
          >
            {saving === 'draft' ? 'Saving…' : 'Save as draft'}
          </Button>
          {canPublish && asksClient && (
            <Button onClick={() => submit('schedule')} disabled={busy}>
              {saving === 'schedule' ? 'Sending…' : 'Send to client for approval'}
            </Button>
          )}
          {canPublish && !asksClient && (
            <>
              <Button variant="ai" onClick={() => submit('now')} disabled={busy}>
                {saving === 'now' ? 'Queuing…' : 'Post now'}
              </Button>
              <Button onClick={() => submit('schedule')} disabled={busy}>
                {saving === 'schedule' ? 'Scheduling…' : group ? 'Update' : 'Add to Calendar'}
              </Button>
            </>
          )}
        </div>
      </div>

      <DropOverlay shown={dropping} />
      {tray && trayItem && (
        <MediaTray
          files={tray.files}
          max={POST_MAX_MEDIA - trayItem.media.length}
          clientId={postClientId}
          caption={
            trayItem.content.trim()
              ? undefined
              : {
                  value: trayCaption,
                  onChange: setTrayCaption,
                  maxLength: POST_CONTENT_MAX_LENGTH,
                  placeholder: 'Write the text of the post',
                }
          }
          sendLabel={(count) => (count > 1 ? `Add ${count} files to the post` : 'Add to post')}
          onPdfs={openDocuments}
          onSend={(media) => addToItem(tray.key, media)}
          onClose={() => setTray(null)}
        />
      )}
      {pdfs && documentsClient && (
        <DocumentsTray
          clientId={documentsClient.id}
          clientName={documentsClient.name}
          files={pdfs}
          onAdded={(count) => setNotice(documentsAddedText(count))}
          onClose={() => setPdfs(null)}
        />
      )}
    </div>
  );
}

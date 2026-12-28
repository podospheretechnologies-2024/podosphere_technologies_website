import type { ReactNode } from 'react';
import { Button } from '@/shared/components/ui/button';
import { INBOX_LABEL_MAX, INBOX_LABELS_PER_THREAD } from '../../config/inbox';
import { WEBSITE_PLATFORM } from '../../config/website-chat';
import { formatDateTime, kindName, platformName } from '../../lib/inbox.client';
import { visitorPage } from '../../lib/website-chat.client';
import type { InboxThreadDetail } from '../../types/inbox';
import { ChatAdSource } from './chat-ad-source';
import { Chip } from './inbox-fields';
import { TagInput } from './tag-input';

export function ChatDetails({
  chat,
  labelSuggestions,
  busy,
  onLabels,
  onDeleteVisitorChat,
}: {
  chat: InboxThreadDetail;
  labelSuggestions: string[];
  busy: boolean;
  onLabels: (labels: string[]) => void;
  /** Undefined for people who may not do this. Only used on a website chat. */
  onDeleteVisitorChat?: () => void;
}) {
  const isWebsite = chat.platform === WEBSITE_PLATFORM;
  const kind = isWebsite ? null : kindName(chat.kind);
  const triage = [chat.aiLabel, chat.aiPriority, chat.aiSentiment].filter(Boolean).join(', ');

  return (
    <div className="space-y-5 text-sm">
      <dl className="space-y-3">
        <Detail term="Client">{chat.clientName ?? 'No client'}</Detail>
        <Detail term="Channel">
          {platformName(chat.platform)}
          {kind && `, last message was a ${kind === 'DM' ? 'DM' : 'comment'}`}
        </Detail>
        {chat.website && (
          <>
            <Detail term="Name">{chat.website.name ?? 'Not given'}</Detail>
            <Detail term="Phone">
              {chat.website.phone ? (
                <a href={`tel:${chat.website.phone.replace(/[^\d+]/g, '')}`} className="underline">
                  {chat.website.phone}
                </a>
              ) : (
                'Not given'
              )}
            </Detail>
            <Detail term="Page">{visitorPage(chat.website)}</Detail>
            <Detail term="Last seen">{formatDateTime(chat.website.lastSeenAt)}</Detail>
          </>
        )}
        <Detail term="Assigned to">{chat.assigneeName ?? 'Nobody yet'}</Detail>
        <Detail term="First response">
          {chat.firstResponseAt
            ? formatDateTime(chat.firstResponseAt)
            : chat.slaDueAt
              ? `Due ${formatDateTime(chat.slaDueAt)}`
              : 'Not yet'}{' '}
          {chat.overdue ? (
            <Chip tone="danger">Overdue</Chip>
          ) : (
            chat.slaBreachedAt && <Chip tone="warning">Was late</Chip>
          )}
        </Detail>
        {!isWebsite && (
          <Detail term="AI triage">
            <span className="first-letter:uppercase">{triage || 'Not done yet'}</span>
            {chat.aiTriagedAt && (
              <span className="text-muted-foreground block text-xs">
                {formatDateTime(chat.aiTriagedAt)}
              </span>
            )}
          </Detail>
        )}
      </dl>
      <ChatAdSource chat={chat} />
      <TagInput
        label="Labels"
        values={chat.labels}
        onChange={onLabels}
        max={INBOX_LABELS_PER_THREAD}
        maxLength={INBOX_LABEL_MAX}
        suggestions={labelSuggestions}
        placeholder="Type a label, press Enter"
        disabled={busy}
      />
      {isWebsite && onDeleteVisitorChat && (
        <Button
          size="sm"
          variant="danger-ghost"
          className="-ml-3"
          disabled={busy}
          onClick={onDeleteVisitorChat}
        >
          Delete visitor’s chat
        </Button>
      )}
    </div>
  );
}

function Detail({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-muted-foreground text-xs">{term}</dt>
      <dd className="mt-0.5 [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

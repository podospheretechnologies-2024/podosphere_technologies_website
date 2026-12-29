'use client';

import { useState } from 'react';
import { SegmentedControl } from '@/shared/components/ui/segmented-control';
import {
  creatorMessage,
  hasGaps,
  MESSAGE_KINDS,
  MESSAGE_LANGUAGES,
  type MessageKind,
  type MessageLanguage,
} from '../../config/creator-messages';
import { messageValues } from '../../lib/creator-message-values';
import type { CreatorCollab } from '../../types/creators';
import type { SectionProps } from './growth-creators-drawer';
import { CopyButton, Field, selectClass } from './growth-ui';

/** The text somebody most likely needs now. */
function likelyKind({ stage, waiting }: CreatorCollab): MessageKind {
  const is = (kind: string) => waiting.some((item) => item.kind === kind);
  if (is('label_missing')) return 'label';
  if (is('past_due') || is('nothing_received')) return 'content';
  if (stage === 'agreed') return 'terms';
  if (stage === 'product_sent') return 'sent';
  return 'first';
}

export function MessagesSection({ collab, panel }: SectionProps) {
  const [language, setLanguage] = useState<MessageLanguage>('en');
  const [kind, setKind] = useState<MessageKind>(() => likelyKind(collab));
  const text = creatorMessage(
    kind,
    language,
    messageValues(collab, {
      ...{ kind, language },
      ...{ brand: panel.clientName, currency: panel.store.currency },
    })
  );
  return (
    <div className="flex flex-col gap-3">
      <p className="text-muted-foreground text-xs">
        Copy a text and send it yourself. Nothing is sent from here.
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Message">
          <select
            className={selectClass}
            value={kind}
            onChange={(e) => setKind(e.target.value as MessageKind)}
          >
            {MESSAGE_KINDS.map(({ id, label }) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </Field>
        <SegmentedControl
          label="Language"
          options={MESSAGE_LANGUAGES}
          value={language}
          onChange={setLanguage}
        />
      </div>
      <p
        lang={language === 'en' ? 'en' : language === 'hi' ? 'hi' : 'hi-Latn'}
        className="bg-surface-muted rounded-lg p-3 text-sm break-words whitespace-pre-wrap select-text"
      >
        {text}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <CopyButton label="Copy" text={text} />
        {hasGaps(text) && (
          <span className="text-muted-foreground text-xs">
            Fill in the parts in [brackets] before you send it.
          </span>
        )}
      </div>
    </div>
  );
}

'use client';

import { UserPlus } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { INBOX_LABEL_MAX } from '../../config/inbox';
import type { InboxMember } from '../../lib/inbox.client';
import type { InboxBulkInput } from '../../types/inbox-tools';
import { MenuButton, MenuItem } from './menu-button';

export interface BulkBarProps {
  count: number;
  members: InboxMember[];
  /** False: the ticked chats can not be left with nobody. */
  allowNobody?: boolean;
  busy: boolean;
  onAction: (input: Omit<InboxBulkInput, 'ids'>) => void;
  onCancel: () => void;
}

/** What can be done with the ticked chats. */
export function BulkBar({
  count,
  members,
  allowNobody = true,
  busy,
  onAction,
  onCancel,
}: BulkBarProps) {
  const [label, setLabel] = useState('');

  return (
    <div
      role="group"
      aria-label="Ticked chats"
      aria-busy={busy}
      className="border-border bg-surface-muted/60 space-y-2 border-b p-3"
    >
      <div className="flex items-center justify-between gap-2">
        <p role="status" className="text-sm font-medium tabular-nums">
          {count} selected
        </p>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          size="sm"
          variant="secondary"
          disabled={busy}
          onClick={() => onAction({ action: 'close' })}
        >
          Close
        </Button>
        <Button
          size="sm"
          variant="secondary"
          disabled={busy}
          onClick={() => onAction({ action: 'read' })}
        >
          Mark read
        </Button>
        <MenuButton
          label="Assign to"
          text="Assign to"
          icon={<UserPlus className="size-3.5" aria-hidden />}
        >
          {allowNobody && (
            <MenuItem
              disabled={busy}
              onClick={() => onAction({ action: 'assign', assigneeId: null })}
            >
              Nobody
            </MenuItem>
          )}
          {members.map((member) => (
            <MenuItem
              key={member.id}
              disabled={busy}
              onClick={() => onAction({ action: 'assign', assigneeId: member.id })}
            >
              {member.name}
            </MenuItem>
          ))}
        </MenuButton>
      </div>
      <form
        className="flex gap-1.5"
        onSubmit={(event) => {
          event.preventDefault();
          const text = label.trim();
          if (text && !busy) onAction({ action: 'label', label: text });
        }}
      >
        <input
          value={label}
          maxLength={INBOX_LABEL_MAX}
          aria-label="Label to add"
          placeholder="Label, such as VIP"
          onChange={(event) => setLabel(event.target.value)}
          className="border-border bg-surface placeholder:text-muted-foreground focus:border-primary h-8 min-w-0 flex-1 rounded-lg border px-2.5 text-sm"
        />
        <Button type="submit" size="sm" variant="secondary" disabled={busy || !label.trim()}>
          Add label
        </Button>
      </form>
    </div>
  );
}

import type { SelectHTMLAttributes } from 'react';
import type { InboxMember } from '../../lib/inbox.client';
import { Select } from './inbox-fields';

/** Who handles a chat. */
export function AssigneeSelect({
  assigneeId,
  assigneeName,
  members,
  onAssign,
  ...props
}: {
  assigneeId: string | null;
  assigneeName: string | null;
  /** The people who may open this chat. */
  members: InboxMember[];
  onAssign: (assigneeId: string | null) => void;
} & Omit<SelectHTMLAttributes<HTMLSelectElement>, 'value' | 'onChange' | 'children'>) {
  // The person may have left the team or lost access since the chat was assigned.
  const missing = !members.some((member) => member.id === assigneeId);
  return (
    <Select
      value={assigneeId ?? ''}
      onChange={(event) => onAssign(event.target.value || null)}
      {...props}
    >
      <option value="">Not assigned</option>
      {assigneeId && missing && <option value={assigneeId}>{assigneeName ?? 'Someone else'}</option>}
      {members.map((member) => (
        <option key={member.id} value={member.id}>
          {member.name}
        </option>
      ))}
    </Select>
  );
}

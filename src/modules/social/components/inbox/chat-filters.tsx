import type { InboxFilterPlatform, InboxKind } from '../../config/inbox';
import { NO_INBOX_FILTERS, type InboxFilters, type InboxMember } from '../../lib/inbox.client';
import { Select } from './inbox-fields';

const AI_LABELS = ['question', 'complaint', 'lead', 'spam', 'praise', 'other'];

export function ChatFilters({
  filters,
  onChange,
  labels,
  members,
  hideAssignee,
}: {
  filters: InboxFilters;
  onChange: (filters: InboxFilters) => void;
  labels: string[];
  members: InboxMember[];
  hideAssignee: boolean;
}) {
  function patch(partial: Partial<InboxFilters>) {
    onChange({ ...filters, ...partial });
  }

  return (
    <div className="border-border grid grid-cols-2 gap-2 rounded-xl border p-2.5">
      <Select
        aria-label="Platform"
        className="h-9 px-2"
        value={filters.platform}
        onChange={(event) => patch({ platform: event.target.value as InboxFilterPlatform | '' })}
      >
        <option value="">Any platform</option>
        <option value="instagram">Instagram</option>
        <option value="facebook">Facebook</option>
        <option value="website">Website</option>
      </Select>
      <Select
        aria-label="Comment or direct message"
        className="h-9 px-2"
        value={filters.kind}
        onChange={(event) => patch({ kind: event.target.value as InboxKind | '' })}
      >
        <option value="">Comments and DMs</option>
        <option value="comment">Comments</option>
        <option value="dm">DMs</option>
      </Select>
      <Select
        aria-label="Label"
        className="h-9 px-2"
        value={filters.label}
        onChange={(event) => patch({ label: event.target.value })}
      >
        <option value="">Any label</option>
        {labels.map((label) => (
          <option key={label} value={label}>
            {label}
          </option>
        ))}
      </Select>
      <Select
        aria-label="Topic found by AI"
        className="h-9 px-2 capitalize"
        value={filters.aiLabel}
        onChange={(event) => patch({ aiLabel: event.target.value })}
      >
        <option value="">Any AI topic</option>
        {AI_LABELS.map((label) => (
          <option key={label} value={label}>
            {label}
          </option>
        ))}
      </Select>
      {!hideAssignee && (
        <Select
          aria-label="Assigned to"
          className="h-9 px-2"
          value={filters.assigneeId}
          onChange={(event) => patch({ assigneeId: event.target.value })}
        >
          <option value="">Anyone</option>
          <option value="unassigned">Not assigned</option>
          {members.map((member) => (
            <option key={member.id} value={member.id}>
              {member.name}
            </option>
          ))}
        </Select>
      )}
      <button
        type="button"
        onClick={() => onChange(NO_INBOX_FILTERS)}
        className="text-muted-foreground hover:text-foreground h-9 rounded-lg px-2 text-left text-xs font-medium underline"
      >
        Clear filters
      </button>
    </div>
  );
}

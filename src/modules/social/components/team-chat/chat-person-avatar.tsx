import { Briefcase, Users } from 'lucide-react';
import { ChatAvatar } from '../inbox/chat-avatar';

const MARKS = { client: Briefcase, group: Users, person: null };

/** Initials with a small sign for clients and groups. A teammate has none. */
export function ChatPersonAvatar({
  id,
  name,
  kind,
  size,
}: {
  id: string;
  name: string;
  kind: keyof typeof MARKS;
  size?: 'sm' | 'md';
}) {
  const Icon = MARKS[kind];
  return (
    <ChatAvatar
      id={id}
      name={name}
      size={size}
      mark={
        Icon && (
          <span
            aria-hidden
            className="bg-surface border-border text-foreground absolute -right-1 -bottom-1 flex size-5 items-center justify-center rounded-full border"
          >
            <Icon className="size-3" />
          </span>
        )
      }
    />
  );
}

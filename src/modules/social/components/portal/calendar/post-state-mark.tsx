import {
  CalendarCheck,
  CalendarClock,
  CircleAlert,
  CircleCheck,
  Hourglass,
  PencilLine,
  Search,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/shared/lib/cn';
import { PORTAL_POST_STATE_LABEL } from '../../../config/portal-post-states';
import type { PortalPostState } from '../../../types/portal-content';

const MARKS: Record<PortalPostState, { icon: LucideIcon; text: string; border: string }> = {
  needs_you: { icon: CircleAlert, text: 'text-warning', border: 'border-l-warning' },
  changes_asked: { icon: PencilLine, text: 'text-ai', border: 'border-l-ai' },
  approved: { icon: CalendarCheck, text: 'text-primary', border: 'border-l-primary' },
  planned: {
    icon: CalendarClock,
    text: 'text-muted-foreground',
    border: 'border-l-muted-foreground',
  },
  delayed: { icon: Hourglass, text: 'text-muted-foreground', border: 'border-l-muted-foreground' },
  checking: { icon: Search, text: 'text-muted-foreground', border: 'border-l-muted-foreground' },
  published: { icon: CircleCheck, text: 'text-success', border: 'border-l-success' },
};

export function stateBorder(state: PortalPostState): string {
  return MARKS[state].border;
}

/** Icon, colour and word together: the colour alone never carries the meaning. */
export function PostStateMark({
  state,
  className,
}: {
  state: PortalPostState;
  className?: string;
}) {
  const { icon: Icon, text } = MARKS[state];
  return (
    <span className={cn('flex min-w-0 items-start gap-1 leading-tight font-medium', className)}>
      <Icon aria-hidden className={cn('size-[1.15em] shrink-0', text)} />
      <span className="min-w-0">{PORTAL_POST_STATE_LABEL[state]}</span>
    </span>
  );
}

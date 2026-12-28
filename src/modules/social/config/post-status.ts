import type { ApprovalStep, PostState } from '../types/post';

/** Where a post stands, in the words the team uses: the state and the review step in one. */
export type PostStatus =
  'draft' | 'team' | 'client' | 'change' | 'approved' | 'scheduled' | 'published' | 'failed';

export interface PostStatusStyle {
  label: string;
  /** Solid colour: the bar on a calendar chip and the dot in the legend. */
  fill: string;
  side: string;
  badge: string;
}

export const POST_STATUS: Record<PostStatus, PostStatusStyle> = {
  draft: {
    label: 'Draft',
    fill: 'bg-muted-foreground',
    side: 'border-l-muted-foreground',
    badge: 'bg-surface-muted text-muted-foreground',
  },
  team: {
    label: 'With team',
    fill: 'bg-ai',
    side: 'border-l-ai',
    badge: 'bg-ai/15 text-ai',
  },
  client: {
    label: 'With client',
    fill: 'bg-warning',
    side: 'border-l-warning',
    badge: 'bg-warning/15 text-warning',
  },
  change: {
    label: 'Change asked',
    fill: 'bg-danger',
    side: 'border-l-danger',
    badge: 'bg-danger/15 text-danger',
  },
  approved: {
    label: 'Approved',
    fill: 'bg-primary',
    side: 'border-l-primary',
    badge: 'bg-primary/15 text-primary',
  },
  scheduled: {
    label: 'Scheduled',
    fill: 'bg-primary',
    side: 'border-l-primary',
    badge: 'bg-primary/15 text-primary',
  },
  published: {
    label: 'Published',
    fill: 'bg-success',
    side: 'border-l-success',
    badge: 'bg-success/15 text-success',
  },
  failed: {
    label: 'Failed',
    fill: 'bg-danger',
    side: 'border-l-danger',
    badge: 'bg-danger/15 text-danger',
  },
};

const STEP_STATUS: Record<ApprovalStep, PostStatus> = {
  INTERNAL: 'team',
  CLIENT: 'client',
  REJECTED: 'change',
  APPROVED: 'approved',
};

export function postStatus(post: {
  state: PostState;
  approvalStep: ApprovalStep | null;
}): PostStatus {
  if (post.state === 'published') return 'published';
  if (post.state === 'error') return 'failed';
  // A scheduled post either has a yes, or needed none.
  if (post.state === 'queue') return post.approvalStep === 'APPROVED' ? 'approved' : 'scheduled';
  return post.approvalStep ? STEP_STATUS[post.approvalStep] : 'draft';
}

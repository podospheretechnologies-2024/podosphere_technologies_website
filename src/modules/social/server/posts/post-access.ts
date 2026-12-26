import 'server-only';
import { getAccess, type PermissionNeed } from '@/shared/server/access';
import { customerIdAllowed, getClientScope, type ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import type { PostSaveType } from '../../config/posts';
import type { AgencyApprovalAction } from '../approvals/approval-transitions';
import { postRepository } from './post.repository';

/**
 * Rights a MEMBER needs on the post's client. OWNER/ADMIN always pass.
 * - save, move or delete a draft, upload media for it: `draft` (or `publish`, which is the larger right)
 * - schedule, post now, retry, and any change to a post that is no longer a draft: `publish`
 */
export const DRAFT_WORK: PermissionNeed = ['draft', 'publish'];

export function permissionToSave(type: PostSaveType): PermissionNeed {
  return type === 'draft' ? DRAFT_WORK : 'publish';
}

/** The author of a draft may ask the agency to review it. Everything after that needs `approve`. */
export function permissionForApproval(action: AgencyApprovalAction): PermissionNeed {
  return action === 'submit_internal' ? ['draft', 'approve'] : 'approve';
}

/**
 * Scope for changing an existing post. A MEMBER may only change a post when every channel of it
 * belongs to clients in their scope, and needs `publish` once it is more than a draft.
 */
export async function scopeForPostChange(
  group: string,
  permission: PermissionNeed = DRAFT_WORK
): Promise<ClientScope> {
  const scope = await getClientScope(permission);
  const access = await getAccess();
  if (access.role !== 'MEMBER') return scope;

  const rows = await postRepository.listGroupOwners(scope.organizationId, group);
  const own = rows.filter((row) => customerIdAllowed(scope, row.customerId));
  if (own.length === 0) {
    throw new HttpError(404, 'Post not found');
  }
  if (own.length < rows.length) {
    throw new HttpError(
      403,
      'This post also goes to channels you do not manage. Ask an admin to change it.'
    );
  }
  if (own.some((row) => row.state !== 'DRAFT' && !access.can('publish', row.customerId))) {
    throw new HttpError(
      403,
      'Only drafts can be changed with your rights. Ask an admin for the “Schedule / publish” right.'
    );
  }
  return scope;
}

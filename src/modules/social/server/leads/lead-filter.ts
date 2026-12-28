import 'server-only';
import type { Prisma } from '@/generated/prisma/client';
import { scopeWhere, type ClientScope } from '@/shared/server/client-scope';

export interface LeadFilter {
  stage?: string;
  source?: string;
  /** Part of a name, email or phone number. */
  search?: string;
  assigneeId?: string | null;
  /** Meta's id of a lead form. */
  formId?: string;
}

/** A phone number typed with spaces, dashes or brackets is saved without them. */
function searchWhere(search: string): Prisma.SocialLeadWhereInput {
  const digits = /^[\d\s()+-]+$/.test(search) ? search.replace(/\D/g, '') : '';
  return {
    OR: [
      { name: { contains: search } },
      { email: { contains: search } },
      { phone: { contains: search } },
      ...(digits ? [{ phone: { contains: digits } }, { waId: { contains: digits } }] : []),
    ],
  };
}

/** The leads of a scope that match every given part of the filter. */
export function leadWhere(
  scope: ClientScope,
  filter: LeadFilter = {}
): Prisma.SocialLeadWhereInput {
  const { stage, source, search, assigneeId, formId } = filter;
  return {
    ...scopeWhere(scope),
    ...(stage ? { stage } : {}),
    ...(source ? { source } : {}),
    ...(assigneeId !== undefined ? { assigneeId } : {}),
    // Leads from before we kept the form id in its own column have it in the payload.
    ...(formId
      ? { OR: [{ formId }, { formId: null, payload: { path: '$.form_id', equals: formId } }] }
      : {}),
    ...(search ? { AND: [searchWhere(search)] } : {}),
  };
}

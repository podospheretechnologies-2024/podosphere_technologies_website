import 'server-only';
import type { Prisma } from '@/generated/prisma/client';
import type { ClientScope } from '@/shared/server/client-scope';
import { ownedWhere } from '@/shared/server/own-scope';

export interface LeadFilter {
  /** One lead, for a link from an alert. */
  id?: string;
  stage?: string;
  source?: string;
  /** Part of a name, email or phone number. */
  search?: string;
  assigneeId?: string | null;
  /** Meta's id of a lead form. */
  formId?: string;
}

/** Name, email or phone. A number is found however it was typed: "+91 98765 43210", "098765...". */
export function leadSearchWhere(search: string): Prisma.SocialLeadWhereInput {
  const digits = search.replace(/\D/g, '').replace(/^0+/, '');
  const isNumber = digits.length >= 4 && /^[\d\s()+.-]+$/.test(search);
  return {
    OR: [
      { name: { contains: search } },
      { email: { contains: search } },
      { phone: { contains: search } },
      ...(isNumber ? [{ phone: { contains: digits } }, { waId: { contains: digits } }] : []),
    ],
  };
}

/** The leads that this person may see and that match every given part of the filter. */
export function leadWhere(
  scope: ClientScope,
  filter: LeadFilter = {}
): Prisma.SocialLeadWhereInput {
  const { id, stage, source, search, assigneeId, formId } = filter;
  return ownedWhere(scope, 'lead', {
    ...(id ? { id } : {}),
    ...(stage ? { stage } : {}),
    ...(source ? { source } : {}),
    ...(assigneeId !== undefined ? { assigneeId } : {}),
    // Leads from before we kept the form id in its own column have it in the payload.
    ...(formId
      ? { OR: [{ formId }, { formId: null, payload: { path: '$.form_id', equals: formId } }] }
      : {}),
    ...(search ? { AND: [leadSearchWhere(search)] } : {}),
  });
}

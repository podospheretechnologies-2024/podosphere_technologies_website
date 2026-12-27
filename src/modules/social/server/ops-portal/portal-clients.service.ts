import 'server-only';
import { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { HttpError } from '@/shared/server/http-error';
import { planService } from '../billing/plan.service';
import { portalTabsFromOrgDefaults } from '../customers/customer.service';
import { toWaId } from '../whatsapp/wa-id';
import { stopLeadSharing } from './lead-sharing';
import type { LinkClientBody, UpdateClientBody } from './ops-portal.schema';

const summarySelect = {
  id: true,
  name: true,
  clientType: true,
  opsPortalClientId: true,
  whatsappPhone: true,
  createdAt: true,
  integrations: {
    where: { deletedAt: null, inBetweenSteps: false },
    select: { providerIdentifier: true, name: true },
    orderBy: { name: 'asc' as const },
  },
} satisfies Prisma.SocialCustomerSelect;

type SummaryRow = Prisma.SocialCustomerGetPayload<{ select: typeof summarySelect }>;

function toSummary(row: SummaryRow) {
  return {
    id: row.id,
    name: row.name,
    clientType: row.clientType,
    opsPortalClientId: row.opsPortalClientId,
    whatsappPhone: row.whatsappPhone,
    channels: row.integrations.map((item) => ({ provider: item.providerIdentifier, name: item.name })),
    createdAt: row.createdAt.toISOString(),
  };
}

/** Empty becomes null; anything else must be a number WhatsApp can use. */
function cleanPhone(value: string | null): string | null {
  if (!value) return null;
  if (!toWaId(value)) {
    throw new HttpError(400, 'WhatsApp number needs a country code, e.g. +9198…');
  }
  return value;
}

/** Without a number there is nowhere to send the reminders. */
function phoneData(phone: string | null) {
  return phone
    ? { whatsappPhone: phone }
    : {
        whatsappPhone: null,
        whatsappReportEnabled: false,
        whatsappApprovalEnabled: false,
        whatsappPaymentEnabled: false,
      };
}

async function loadSummary(organizationId: string, customerId: string) {
  const row = await prisma.socialCustomer.findFirst({
    where: { id: customerId, organizationId, deletedAt: null },
    select: summarySelect,
  });
  if (!row) throw new HttpError(404, 'Client not found');
  return toSummary(row);
}

function findByPortalId(organizationId: string, opsPortalClientId: string) {
  return prisma.socialCustomer.findFirst({
    where: { organizationId, opsPortalClientId, deletedAt: null },
    select: { id: true },
  });
}

const ALREADY_LINKED = 'This portal client is already linked to a different Podo Social client';

/** The unique (organization, portal id) index was hit by a call running at the same time. */
const isDuplicate = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

export const portalClientsService = {
  async list(organizationId: string) {
    const rows = await prisma.socialCustomer.findMany({
      where: { organizationId, deletedAt: null },
      select: summarySelect,
      orderBy: { name: 'asc' },
    });
    // The portal needs every client's name to choose from. The rest is for linked clients only.
    return rows.map((row) =>
      row.opsPortalClientId
        ? toSummary(row)
        : { ...toSummary(row), clientType: null, whatsappPhone: null, channels: [] }
    );
  },

  async linkOrCreate(organizationId: string, body: LinkClientBody) {
    const { opsPortalClientId } = body;
    const phone = body.whatsappPhone === undefined ? undefined : cleanPhone(body.whatsappPhone);
    const holder = await findByPortalId(organizationId, opsPortalClientId);

    if (body.socialCustomerId) {
      const customer = await prisma.socialCustomer.findFirst({
        where: { id: body.socialCustomerId, organizationId, deletedAt: null },
        select: { id: true, opsPortalClientId: true, whatsappPhone: true },
      });
      if (!customer) throw new HttpError(404, 'Client not found');
      if (holder && holder.id !== customer.id) throw new HttpError(409, ALREADY_LINKED);
      if (customer.opsPortalClientId && customer.opsPortalClientId !== opsPortalClientId) {
        throw new HttpError(409, 'That Podo Social client is already linked to another portal client');
      }
      try {
        await prisma.socialCustomer.updateMany({
          where: { id: customer.id, organizationId, deletedAt: null },
          // Name is never overwritten; a number is only filled in when there is none.
          data: {
            opsPortalClientId,
            ...(phone && !customer.whatsappPhone ? { whatsappPhone: phone } : {}),
          },
        });
      } catch (error) {
        if (isDuplicate(error)) throw new HttpError(409, ALREADY_LINKED);
        throw error;
      }
      return { created: false, client: await loadSummary(organizationId, customer.id) };
    }

    if (holder) {
      return { created: false, client: await loadSummary(organizationId, holder.id) };
    }

    await planService.assertClientCapacity(organizationId);
    let customerId: string;
    try {
      customerId = await prisma.$transaction(async (tx) => {
        // A deleted client may still hold the id from before the link was freed on delete.
        await tx.socialCustomer.updateMany({
          where: { organizationId, opsPortalClientId, deletedAt: { not: null } },
          data: { opsPortalClientId: null },
        });
        const portalTabs = await portalTabsFromOrgDefaults(tx, organizationId);
        const created = await tx.socialCustomer.create({
          data: {
            organizationId,
            name: body.name,
            onboardingStep: 'created',
            opsPortalClientId,
            whatsappPhone: phone ?? null,
            ...(portalTabs !== undefined ? { portalTabs } : {}),
          },
          select: { id: true },
        });
        return created.id;
      });
    } catch (error) {
      // Two calls for the same portal client at once: the unique index lets one win.
      if (!isDuplicate(error)) throw error;
      const winner = await findByPortalId(organizationId, opsPortalClientId);
      if (!winner) throw new HttpError(409, ALREADY_LINKED);
      return { created: false, client: await loadSummary(organizationId, winner.id) };
    }
    return { created: true, client: await loadSummary(organizationId, customerId) };
  },

  async update(organizationId: string, customerId: string, body: UpdateClientBody) {
    const data: Prisma.SocialCustomerUpdateManyMutationInput = {
      ...(body.name !== undefined ? { name: body.name } : {}),
      ...(body.whatsappPhone !== undefined ? phoneData(cleanPhone(body.whatsappPhone)) : {}),
    };
    const updated = await prisma.socialCustomer.updateMany({
      where: { id: customerId, organizationId, deletedAt: null },
      data,
    });
    if (updated.count === 0) throw new HttpError(404, 'Client not found');
    return loadSummary(organizationId, customerId);
  },

  async unlink(organizationId: string, customerId: string): Promise<void> {
    const updated = await prisma.socialCustomer.updateMany({
      where: { id: customerId, organizationId, deletedAt: null },
      data: { opsPortalClientId: null },
    });
    if (updated.count === 0) throw new HttpError(404, 'Client not found');
    await stopLeadSharing(organizationId, customerId);
  },
};

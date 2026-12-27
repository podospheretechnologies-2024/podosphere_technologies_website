import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { billingService } from '@/modules/social/server/billing/billing.service';
import { isGstin } from '@/modules/social/config/billing';
import { isPlanKey } from '@/modules/social/config/plans';
import { getCurrentOrganization } from '@/shared/server/current-organization';
import { requireRole } from '@/shared/server/access';
import { errorResponse, HttpError } from '@/shared/server/http-error';

export async function GET() {
  try {
    const organization = await getCurrentOrganization();
    await requireRole('ADMIN');
    return Response.json(await billingService.status(organization.id));
  } catch (error) {
    return errorResponse(error);
  }
}

const buyerSchema = z.object({
  buyerGstin: z
    .string()
    .trim()
    .toUpperCase()
    .refine((value) => !value || isGstin(value), {
      message: 'Enter a valid 15-character GSTIN, like 22AAAAA0000A1Z5, or leave it empty',
    })
    .optional()
    .nullable(),
  placeOfSupply: z.string().trim().max(120).optional().nullable(),
});

const schema = buyerSchema.extend({
  plan: z.string(),
  /** Prefer Razorpay subscription when a plan id is mapped; otherwise order. */
  mode: z.enum(['order', 'subscription']).default('subscription'),
});

/** The GST details on their own, without choosing a plan. */
export async function PATCH(request: NextRequest) {
  try {
    const organization = await getCurrentOrganization();
    const ctx = await requireRole('ADMIN');
    if (ctx.impersonatedBy) {
      throw new HttpError(403, 'Billing changes are not allowed while impersonating');
    }
    await billingService.saveBuyer(organization.id, buyerSchema.parse(await request.json()));
    return Response.json(await billingService.status(organization.id));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const organization = await getCurrentOrganization();
    const ctx = await requireRole('ADMIN');
    if (ctx.impersonatedBy) {
      throw new HttpError(403, 'Billing changes are not allowed while impersonating');
    }
    const body = schema.parse(await request.json());
    if (!isPlanKey(body.plan)) {
      throw new HttpError(400, 'Unknown plan');
    }
    const buyer = {
      buyerGstin: body.buyerGstin,
      placeOfSupply: body.placeOfSupply,
    };
    if (body.mode === 'order') {
      return Response.json(await billingService.createOrder(organization.id, body.plan, buyer));
    }
    return Response.json(
      await billingService.createSubscription(organization.id, body.plan, buyer)
    );
  } catch (error) {
    return errorResponse(error);
  }
}

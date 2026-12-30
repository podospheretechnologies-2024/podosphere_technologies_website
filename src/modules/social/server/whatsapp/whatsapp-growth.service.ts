import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import { decrypt, encrypt } from '@/shared/lib/crypto';
import { getServerEnv } from '@/shared/lib/env';
import { singleAssignedCustomerId, scopeWhere, type ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import { assertSeesAll } from '@/shared/server/own-scope';
import { whatsappBroadcastRatePaise } from '../../config/billing';
import { CALL_KEEP_DAYS } from '../../config/whatsapp-calls';
import {
  parsePortalTabsConfig,
  portalWhatsAppDailyCap,
} from '../../config/portal-tabs';
import { planService } from '../billing/plan.service';
import { forgetSaved } from '../saved-answers/saved-answer';
import { graphErrorText } from '../analytics/insight-rows';
import { whatsappService } from '../whatsapp/whatsapp.service';
import { GraphApiError } from '../integrations/providers/meta/graph-client';
import { resolveAgencyNumber } from './agency-number';
import { toWaId } from './wa-id';
import { savedForPage, TOKEN_DEAD, type WhatsAppSavedAccount } from './whatsapp-saved';

const STATS_DAYS = 30;

/** A number that goes to another client starts without calls: nobody there agreed to recordings. */
const CALLS_OFF = {
  callsEnabled: false,
  callsOutbound: false,
  callsRecord: false,
  callsTranscribe: false,
  callsSummarize: false,
  callsRecordPurpose: '',
  callsLanguage: 'hi',
  callsKeepDays: CALL_KEEP_DAYS.default,
  callsWebhookAt: null,
};

type GraphErrorBody = { message?: string; code?: number; error_subcode?: number };

/** Single selected client → that id; 'all' → null (agency-shared connection). */
function customerIdForWrite(scope: ClientScope): string | null {
  return singleAssignedCustomerId(scope);
}

/**
 * Attach this app to a WABA so Meta delivers messages/statuses to /api/webhooks/whatsapp.
 * App-level /{app-id}/subscriptions alone is not enough for Embedded Signup numbers.
 */
async function subscribeWabaApps(wabaId: string, accessToken: string): Promise<void> {
  const env = getServerEnv();
  const response = await fetch(
    `https://graph.facebook.com/${env.META_GRAPH_VERSION}/${wabaId}/subscribed_apps`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (!response.ok) {
    const detail = (await response.json().catch(() => ({}))) as { error?: { message?: string } };
    throw new HttpError(
      502,
      detail.error?.message || 'Could not subscribe this WhatsApp account to Podo Social webhooks'
    );
  }
}

/** Best-effort detach on disconnect — never blocks deleting the local connection. */
async function unsubscribeWabaApps(wabaId: string, accessToken: string): Promise<void> {
  const env = getServerEnv();
  try {
    const response = await fetch(
      `https://graph.facebook.com/${env.META_GRAPH_VERSION}/${wabaId}/subscribed_apps`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );
    if (!response.ok) {
      const detail = (await response.json().catch(() => ({}))) as { error?: { message?: string } };
      console.warn(
        `[whatsapp] unsubscribe subscribed_apps failed for waba=${wabaId}: ${
          detail.error?.message ?? `HTTP ${response.status}`
        }`
      );
    }
  } catch (error) {
    console.warn(
      `[whatsapp] unsubscribe subscribed_apps failed for waba=${wabaId}: ${
        error instanceof Error ? error.message : 'unknown error'
      }`
    );
  }
}

/** The text of a failed read; a dead token always has the same one, see `savedForPage`. */
function readError(status: number, error: GraphErrorBody | undefined, text: string): HttpError {
  const { message = '', code, error_subcode: subcode } = error ?? {};
  const dead = new GraphApiError(message, status, code, subcode).isAuthError;
  return dead ? new HttpError(503, TOKEN_DEAD) : new HttpError(502, text);
}

/**
 * The WhatsApp Business account of this scope. Without a connection the one of .env, but only where
 * this workspace also sends from it (`resolveAgencyNumber`): it belongs to whoever runs this server.
 */
async function accountOf(
  scope: ClientScope
): Promise<(WhatsAppSavedAccount & { wabaId: string; token: string }) | null> {
  const { organizationId } = scope;
  const connection = await prisma.socialWhatsAppConnection.findFirst({ where: scopeWhere(scope) });
  if (connection) {
    const { id, wabaId, accessToken } = connection;
    return { organizationId, savedId: id, wabaId, token: decrypt(accessToken) };
  }
  const env = getServerEnv();
  const { WHATSAPP_WABA_ID: wabaId, WHATSAPP_ACCESS_TOKEN: token } = env;
  if (!wabaId || !token) return null;
  const agency = await resolveAgencyNumber(organizationId);
  if (!agency || agency.connection) return null;
  return { organizationId, savedId: agency.phoneNumberId, wabaId, token };
}

export const whatsappOnboardingService = {
  config() {
    const env = getServerEnv();
    return {
      configured: Boolean(env.META_APP_ID && env.WHATSAPP_EMBEDDED_SIGNUP_CONFIG_ID && env.META_APP_SECRET),
      appId: env.META_APP_ID ?? null,
      configId: env.WHATSAPP_EMBEDDED_SIGNUP_CONFIG_ID ?? null,
      graphVersion: env.META_GRAPH_VERSION,
    };
  },

  async connection(scope: ClientScope) {
    const row = await prisma.socialWhatsAppConnection.findFirst({ where: scopeWhere(scope) });
    if (!row) return null;
    return {
      id: row.id,
      wabaId: row.wabaId,
      phoneNumberId: row.phoneNumberId,
      displayPhone: row.displayPhone,
      businessName: row.businessName,
      customerId: row.customerId,
      connectedAt: row.createdAt.toISOString(),
    };
  },

  /** All numbers for this org (Phase 6.3) — assign each to a client or leave agency-shared. */
  async listConnections(organizationId: string, clientIds: 'all' | string[] = 'all') {
    const rows = await prisma.socialWhatsAppConnection.findMany({
      where: {
        organizationId,
        ...(clientIds === 'all' ? {} : { customerId: { in: clientIds } }),
      },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        wabaId: true,
        phoneNumberId: true,
        displayPhone: true,
        businessName: true,
        customerId: true,
        createdAt: true,
      },
    });
    return rows.map((row) => ({
      id: row.id,
      wabaId: row.wabaId,
      phoneNumberId: row.phoneNumberId,
      displayPhone: row.displayPhone,
      businessName: row.businessName,
      customerId: row.customerId,
      connectedAt: row.createdAt.toISOString(),
    }));
  },

  async assignConnection(
    organizationId: string,
    connectionId: string,
    customerId: string | null
  ) {
    if (customerId) {
      const client = await prisma.socialCustomer.findFirst({
        where: { id: customerId, organizationId, deletedAt: null },
        select: { id: true },
      });
      if (!client) throw new HttpError(404, 'Client not found');
    }
    const before = await prisma.socialWhatsAppConnection.findFirst({
      where: { id: connectionId, organizationId },
      select: { customerId: true },
    });
    if (!before) throw new HttpError(404, 'WhatsApp connection not found');
    const moved = before.customerId !== customerId;
    await prisma.socialWhatsAppConnection.updateMany({
      where: { id: connectionId, organizationId },
      data: { customerId, ...(moved ? CALLS_OFF : {}) },
    });
    return this.listConnections(organizationId);
  },

  async completeSignup(
    scope: ClientScope,
    input: { code: string; wabaId: string; phoneNumberId: string; displayPhone?: string; businessName?: string }
  ) {
    const env = getServerEnv();
    if (!env.META_APP_ID || !env.META_APP_SECRET) {
      throw new HttpError(503, 'Set META_APP_ID and META_APP_SECRET for Embedded Signup');
    }
    const body = new URLSearchParams({
      client_id: env.META_APP_ID,
      client_secret: env.META_APP_SECRET,
      code: input.code,
    });
    const response = await fetch(`https://graph.facebook.com/${env.META_GRAPH_VERSION}/oauth/access_token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
    const payload = (await response.json().catch(() => ({}))) as {
      access_token?: string;
      error?: { message?: string };
    };
    if (!response.ok || !payload.access_token) {
      throw new HttpError(502, payload.error?.message || 'Could not exchange the Embedded Signup code');
    }
    // PS-23: the signup callback often has no number/name; read both from the phone number object.
    let displayPhone = input.displayPhone ?? null;
    let businessName = input.businessName ?? null;
    if (!displayPhone || !businessName) {
      try {
        const info = await fetch(
          `https://graph.facebook.com/${env.META_GRAPH_VERSION}/${input.phoneNumberId}?fields=display_phone_number,verified_name`,
          { headers: { Authorization: `Bearer ${payload.access_token}` } }
        );
        const detail = (await info.json().catch(() => ({}))) as {
          display_phone_number?: string;
          verified_name?: string;
        };
        if (info.ok) {
          displayPhone = displayPhone ?? detail.display_phone_number ?? null;
          businessName = businessName ?? detail.verified_name ?? null;
        }
      } catch (error) {
        console.warn(
          `[whatsapp] phone number lookup failed for ${input.phoneNumberId}: ${error instanceof Error ? error.message : 'unknown'}`
        );
      }
    }
    const customerId = customerIdForWrite(scope);
    const before = await prisma.socialWhatsAppConnection.findUnique({
      where: { phoneNumberId: input.phoneNumberId },
      select: { organizationId: true, customerId: true },
    });
    const moved =
      before &&
      (before.organizationId !== scope.organizationId || before.customerId !== customerId);
    const saved = await prisma.socialWhatsAppConnection.upsert({
      where: { phoneNumberId: input.phoneNumberId },
      create: {
        organizationId: scope.organizationId,
        customerId,
        wabaId: input.wabaId,
        phoneNumberId: input.phoneNumberId,
        displayPhone,
        businessName,
        accessToken: encrypt(payload.access_token),
      },
      update: {
        organizationId: scope.organizationId,
        customerId,
        wabaId: input.wabaId,
        displayPhone,
        businessName,
        accessToken: encrypt(payload.access_token),
        ...(moved ? CALLS_OFF : {}),
      },
    });
    // The number may have been another workspace's or another account's until now.
    await forgetSaved('whatsapp', [saved.id]);
    // Without this, Meta never delivers this WABA's messages/statuses to our webhook.
    await subscribeWabaApps(input.wabaId, payload.access_token);
    return this.connection(scope);
  },

  /**
   * Disconnect one Embedded Signup number: unsubscribe the WABA, then delete the local row.
   * Unsubscribe failures are logged and ignored so the workspace can still clear the token.
   */
  async disconnect(scope: ClientScope, connectionId?: string) {
    const connection = connectionId
      ? await prisma.socialWhatsAppConnection.findFirst({
          where: { id: connectionId, organizationId: scope.organizationId },
        })
      : await prisma.socialWhatsAppConnection.findFirst({ where: scopeWhere(scope) });
    if (!connection) {
      throw new HttpError(404, 'WhatsApp connection not found');
    }

    let token: string | null = null;
    try {
      token = decrypt(connection.accessToken);
    } catch {
      console.warn(
        `[whatsapp] could not decrypt token before disconnect for connection=${connection.id}`
      );
    }
    if (token) {
      await unsubscribeWabaApps(connection.wabaId, token);
    }

    await prisma.socialWhatsAppConnection.delete({ where: { id: connection.id } });
    await forgetSaved('whatsapp', [connection.id]);
    return { success: true as const, id: connection.id };
  },

  async createTemplate(
    scope: ClientScope,
    input: { name: string; language: string; category: string; body: string }
  ) {
    const env = getServerEnv();
    const account = await accountOf(scope);
    if (!account) {
      throw new HttpError(400, 'Connect a WhatsApp number or set WHATSAPP_WABA_ID before creating templates');
    }
    const response = await fetch(
      `https://graph.facebook.com/${env.META_GRAPH_VERSION}/${account.wabaId}/message_templates`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${account.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: input.name,
          language: input.language,
          category: input.category,
          components: [{ type: 'BODY', text: input.body }],
        }),
      }
    );
    const payload = (await response.json().catch(() => ({}))) as {
      id?: string;
      status?: string;
      category?: string;
      error?: { message?: string };
    };
    if (!response.ok) {
      throw new HttpError(502, payload.error?.message || 'Meta rejected the template');
    }
    const { name, language, category, body } = input;
    const status = payload.status ?? 'PENDING';
    await whatsappService.refreshTemplates(account, {
      created: {
        id: payload.id ?? `${name}:${language}`,
        name,
        language,
        status,
        category: payload.category ?? category,
        components: [{ type: 'BODY', text: body }],
      },
    });
    return { id: payload.id ?? null, status };
  },

  /** The saved templates. `data` as in Meta's own answer, without its links, which hold the token. */
  async listTemplates(scope: ClientScope, options: { fresh?: boolean } = {}) {
    const account = await accountOf(scope);
    if (!account) throw new HttpError(400, 'WhatsApp not configured');
    const { templates, saved } = await whatsappService.accountTemplates(account, options);
    return { data: templates, saved };
  },

  async deleteTemplate(scope: ClientScope, name: string) {
    const env = getServerEnv();
    const account = await accountOf(scope);
    if (!account) throw new HttpError(400, 'WhatsApp not configured');

    const response = await fetch(
      `https://graph.facebook.com/${env.META_GRAPH_VERSION}/${account.wabaId}/message_templates?name=${encodeURIComponent(name)}`,
      { method: 'DELETE', headers: { Authorization: `Bearer ${account.token}` } }
    );
    if (!response.ok) throw new HttpError(502, 'Could not delete template from Meta');
    const result = await response.json();
    await whatsappService.refreshTemplates(account, { deleted: name });
    return result;
  },

  /**
   * Subscribe only the WhatsApp Business Account object to our WhatsApp webhook.
   * Merges existing WABA fields so we never drop template/account updates.
   * Never touches the `page` object (Meta/Instagram inbox webhooks).
   * Callback is always `${APP_URL}/api/webhooks/whatsapp` — never a client-supplied URL.
   */
  async configureWebhooks(_scope: ClientScope) {
    const env = getServerEnv();
    if (!env.META_APP_ID || !env.META_APP_SECRET || !env.META_WEBHOOK_VERIFY_TOKEN) {
      throw new HttpError(400, 'App ID, Secret, and Verify Token are required in .env');
    }

    const webhookUrl = `${env.APP_URL.replace(/\/$/, '')}/api/webhooks/whatsapp`;
    if (!webhookUrl.startsWith('https://') && process.env.NODE_ENV === 'production') {
      throw new HttpError(400, 'APP_URL must be HTTPS in production for Meta webhooks');
    }

    const appTokenRes = await fetch(
      `https://graph.facebook.com/oauth/access_token?client_id=${env.META_APP_ID}&client_secret=${env.META_APP_SECRET}&grant_type=client_credentials`
    );
    const { access_token: appToken } = (await appTokenRes.json()) as { access_token?: string };
    if (!appToken) throw new HttpError(502, 'Could not generate App Token');

    const requiredFields = [
      'messages',
      'message_template_status_update',
      'account_update',
      'phone_number_name_update',
      'phone_number_quality_update',
    ];

    // Read current WABA subscription fields and merge — POST replaces the whole field list.
    const listRes = await fetch(
      `https://graph.facebook.com/${env.META_GRAPH_VERSION}/${env.META_APP_ID}/subscriptions`,
      { headers: { Authorization: `Bearer ${appToken}` } }
    );
    const listPayload = (await listRes.json().catch(() => ({}))) as {
      data?: { object?: string; fields?: { name?: string }[] }[];
    };
    const existing =
      listPayload.data
        ?.find((row) => row.object === 'whatsapp_business_account')
        ?.fields?.map((field) => field.name)
        .filter((name): name is string => Boolean(name)) ?? [];
    const fields = [...new Set([...existing, ...requiredFields])].join(',');

    const response = await fetch(
      `https://graph.facebook.com/${env.META_GRAPH_VERSION}/${env.META_APP_ID}/subscriptions`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${appToken}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          object: 'whatsapp_business_account',
          callback_url: webhookUrl,
          verify_token: env.META_WEBHOOK_VERIFY_TOKEN,
          fields,
        }),
      }
    );
    if (!response.ok) {
      const detail = (await response.json().catch(() => ({}))) as { error?: { message?: string } };
      throw new HttpError(502, detail.error?.message || 'Could not subscribe WhatsApp webhook on Meta');
    }

    // Repair Embedded Signup connections made before per-WABA subscribed_apps existed.
    const connection = await prisma.socialWhatsAppConnection.findFirst({
      where: scopeWhere(_scope),
    });
    let wabaSubscribed: string | null = null;
    if (connection) {
      await subscribeWabaApps(connection.wabaId, decrypt(connection.accessToken));
      wabaSubscribed = connection.wabaId;
    }

    return {
      success: true,
      callbackUrl: webhookUrl,
      fields: fields.split(','),
      wabaSubscribed,
    };
  },

  async getAccountHealth(scope: ClientScope, options: { fresh?: boolean } = {}) {
    const env = getServerEnv();
    const account = await accountOf(scope);
    if (!account) return { status: 'NOT_CONFIGURED' as const };

    const load = async () => {
      const response = await fetch(
        `https://graph.facebook.com/${env.META_GRAPH_VERSION}/${account.wabaId}?fields=business_verification_status,message_template_namespace`,
        { headers: { Authorization: `Bearer ${account.token}` } }
      );
      const data = (await response.json().catch(() => ({}))) as {
        business_verification_status?: string;
        message_template_namespace?: string;
        error?: GraphErrorBody;
      };
      if (!response.ok) throw readError(response.status, data.error, 'Could not fetch health data');
      return {
        verificationStatus: data.business_verification_status || 'UNKNOWN',
        namespace: data.message_template_namespace ?? null,
      };
    };
    try {
      const { payload, saved } = await savedForPage(account, 'health', load, options);
      return { status: 'CONFIGURED' as const, ...payload, saved };
    } catch (error) {
      if (!(error instanceof HttpError)) throw error;
      return { status: 'ERROR' as const, details: error.message };
    }
  },

  /**
   * Messages sent and delivered per day for the connected number, as Meta counts them
   * (so it also counts sends made outside this dashboard). Read counts are not part of
   * this report; Meta only exposes them per template after a one-way opt-in.
   */
  async messageStats(scope: ClientScope, options: { fresh?: boolean } = {}) {
    const env = getServerEnv();
    const connection = await prisma.socialWhatsAppConnection.findFirst({ where: scopeWhere(scope) });
    if (!connection) return { status: 'NOT_CONFIGURED' as const };

    const load = async () => {
      const end = Math.floor(Date.now() / 1000);
      const start = end - STATS_DAYS * 86_400;
      const phone = connection.displayPhone?.replace(/\D/g, '');
      const filters =
        `analytics.start(${start}).end(${end}).granularity(DAY)` +
        (phone ? `.phone_numbers(["${phone}"])` : '');
      const response = await fetch(
        `https://graph.facebook.com/${env.META_GRAPH_VERSION}/${connection.wabaId}?fields=${encodeURIComponent(filters)}`,
        { headers: { Authorization: `Bearer ${decrypt(connection.accessToken)}` } }
      );
      const payload = (await response.json().catch(() => ({}))) as {
        analytics?: { data_points?: { start: number; sent?: number; delivered?: number }[] };
        error?: GraphErrorBody;
      };
      if (!response.ok) {
        const text = graphErrorText(payload.error?.message ?? 'Could not fetch message stats');
        throw readError(response.status, payload.error, text);
      }
      const points = payload.analytics?.data_points ?? [];
      return {
        sent: points.reduce((sum, point) => sum + (point.sent ?? 0), 0),
        delivered: points.reduce((sum, point) => sum + (point.delivered ?? 0), 0),
      };
    };
    const { organizationId } = scope;
    const account = { organizationId, savedId: connection.id, wabaId: connection.wabaId };
    try {
      const { payload, saved } = await savedForPage(account, 'stats_30', load, options);
      return { status: 'OK' as const, days: STATS_DAYS, ...payload, saved };
    } catch (error) {
      if (!(error instanceof HttpError)) throw error;
      return { status: 'ERROR' as const, details: error.message };
    }
  },
};

function normalizePhones(phones: string[]) {
  // The stored number is final: normalizing "6591234567" (from +65) again would add 91.
  const waIds = phones.map((phone) => toWaId(phone));
  return [...new Set(waIds.filter((waId): waId is string => Boolean(waId)))];
}

async function filterSendablePhones(organizationId: string, phones: string[]) {
  if (phones.length === 0) {
    return { sendable: [] as string[], optedOut: [] as string[] };
  }
  const optedOutRows = await prisma.whatsAppConversation.findMany({
    where: {
      organizationId,
      waId: { in: phones },
      optedOutAt: { not: null },
    },
    select: { waId: true },
  });
  const optedOut = new Set(optedOutRows.map((row) => row.waId));
  return {
    sendable: phones.filter((phone) => !optedOut.has(phone)),
    optedOut: phones.filter((phone) => optedOut.has(phone)),
  };
}

function mapBroadcastRow(row: {
  id: string;
  name: string;
  templateName: string;
  language: string;
  status: string;
  recipientCount: number;
  sentCount: number;
  customerId: string | null;
  consentAt: Date | null;
  estimatedCostPaise: number | null;
  createdAt: Date;
}) {
  return {
    id: row.id,
    name: row.name,
    templateName: row.templateName,
    language: row.language,
    status: row.status,
    recipientCount: row.recipientCount,
    sentCount: row.sentCount,
    customerId: row.customerId,
    consentAt: row.consentAt?.toISOString() ?? null,
    estimatedCostPaise: row.estimatedCostPaise,
    createdAt: row.createdAt.toISOString(),
  };
}

function variablesFromJson(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string');
}

async function deliverBroadcast(
  scope: ClientScope,
  broadcast: {
    id: string;
    templateName: string;
    language: string;
    recipients: { id: string; phone: string; status: string }[];
  },
  variables: string[]
) {
  const sendable = broadcast.recipients.filter((row) => row.status !== 'skipped_opted_out');
  await prisma.whatsAppBroadcast.update({
    where: { id: broadcast.id },
    data: { status: 'sending' },
  });

  let sent = 0;
  for (const recipient of broadcast.recipients) {
    if (recipient.status === 'skipped_opted_out') continue;
    try {
      const result = await whatsappService.send(scope, {
        type: 'template',
        to: recipient.phone,
        templateName: broadcast.templateName,
        language: broadcast.language,
        variables,
      });
      sent += 1;
      await prisma.whatsAppBroadcastRecipient.update({
        where: { id: recipient.id },
        data: { status: 'sent', wamid: result.messageId || null },
      });
    } catch (error) {
      await prisma.whatsAppBroadcastRecipient.update({
        where: { id: recipient.id },
        data: { status: 'failed', error: error instanceof Error ? error.message : 'Send failed' },
      });
    }
  }

  await prisma.whatsAppBroadcast.update({
    where: { id: broadcast.id },
    data: { sentCount: sent, status: sent === sendable.length ? 'sent' : 'partial' },
  });

  return { sent, total: sendable.length };
}

export const broadcastService = {
  async list(scope: ClientScope) {
    const rows = await prisma.whatsAppBroadcast.findMany({
      where: scopeWhere(scope),
      orderBy: { createdAt: 'desc' },
      take: 20,
    });
    return rows.map(mapBroadcastRow);
  },

  async listPending(scope: ClientScope) {
    const rows = await prisma.whatsAppBroadcast.findMany({
      where: { ...scopeWhere(scope), status: 'pending_approval' },
      orderBy: { createdAt: 'asc' },
      take: 50,
    });
    return rows.map(mapBroadcastRow);
  },

  async estimate(scope: ClientScope, phones: string[]) {
    assertSeesAll(scope, 'a broadcast');
    await planService.assertFeature(scope.organizationId, 'broadcasts');
    const normalized = normalizePhones(phones);
    const { sendable, optedOut } = await filterSendablePhones(scope.organizationId, normalized);
    const ratePaise = whatsappBroadcastRatePaise();
    const messageCount = sendable.length;
    return {
      totalPhones: normalized.length,
      messageCount,
      optedOutCount: optedOut.length,
      optedOut,
      ratePaise,
      estimatedCostPaise: messageCount * ratePaise,
      estimatedCostInr: (messageCount * ratePaise) / 100,
    };
  },

  /**
   * Client prepares a broadcast; agency must approve before Meta send.
   * Does not call WhatsApp Cloud API.
   */
  async createPending(
    scope: ClientScope,
    input: {
      name: string;
      templateName: string;
      language: string;
      phones: string[];
      variables: string[];
      consentAcknowledged: boolean;
    }
  ) {
    await planService.assertFeature(scope.organizationId, 'broadcasts');
    if (!input.consentAcknowledged) {
      throw new HttpError(400, 'Confirm that recipients have consented to WhatsApp marketing messages');
    }
    const customerId = customerIdForWrite(scope);
    if (!customerId) {
      throw new HttpError(400, 'Pick a single client before preparing a broadcast');
    }

    const normalized = normalizePhones(input.phones);
    if (normalized.length === 0) {
      throw new HttpError(400, 'Add at least one phone number');
    }

    const { sendable, optedOut } = await filterSendablePhones(scope.organizationId, normalized);
    if (sendable.length === 0) {
      throw new HttpError(400, 'All recipients have opted out of broadcasts');
    }

    const ratePaise = whatsappBroadcastRatePaise();
    const estimatedCostPaise = sendable.length * ratePaise;
    const consentAt = new Date();

    const broadcast = await prisma.whatsAppBroadcast.create({
      data: {
        organizationId: scope.organizationId,
        customerId,
        name: input.name,
        templateName: input.templateName,
        language: input.language,
        status: 'pending_approval',
        recipientCount: sendable.length,
        variables: input.variables,
        consentAcknowledged: true,
        consentAt,
        estimatedCostPaise,
        recipients: {
          create: [
            ...sendable.map((phone) => ({ phone })),
            ...optedOut.map((phone) => ({ phone, status: 'skipped_opted_out' })),
          ],
        },
      },
    });

    return {
      id: broadcast.id,
      status: broadcast.status,
      recipientCount: sendable.length,
      skippedOptedOut: optedOut.length,
      estimatedCostPaise,
      consentAt: consentAt.toISOString(),
      needsApproval: true as const,
    };
  },

  async send(
    scope: ClientScope,
    input: {
      name: string;
      templateName: string;
      language: string;
      phones: string[];
      variables: string[];
      consentAcknowledged: boolean;
    }
  ) {
    assertSeesAll(scope, 'a broadcast');
    await planService.assertFeature(scope.organizationId, 'broadcasts');
    if (!input.consentAcknowledged) {
      throw new HttpError(400, 'Confirm that recipients have consented to WhatsApp marketing messages');
    }

    const normalized = normalizePhones(input.phones);
    if (normalized.length === 0) {
      throw new HttpError(400, 'Add at least one phone number');
    }

    const { sendable, optedOut } = await filterSendablePhones(scope.organizationId, normalized);
    if (sendable.length === 0) {
      throw new HttpError(400, 'All recipients have opted out of broadcasts');
    }

    const ratePaise = whatsappBroadcastRatePaise();
    const estimatedCostPaise = sendable.length * ratePaise;
    const consentAt = new Date();

    const broadcast = await prisma.whatsAppBroadcast.create({
      data: {
        organizationId: scope.organizationId,
        customerId: customerIdForWrite(scope),
        name: input.name,
        templateName: input.templateName,
        language: input.language,
        status: 'sending',
        recipientCount: sendable.length,
        variables: input.variables,
        consentAcknowledged: true,
        consentAt,
        estimatedCostPaise,
        recipients: {
          create: [
            ...sendable.map((phone) => ({ phone })),
            ...optedOut.map((phone) => ({ phone, status: 'skipped_opted_out' })),
          ],
        },
      },
      include: { recipients: true },
    });

    const { sent, total } = await deliverBroadcast(scope, broadcast, input.variables);

    return {
      id: broadcast.id,
      sent,
      total,
      skippedOptedOut: optedOut.length,
      estimatedCostPaise,
      consentAt: consentAt.toISOString(),
      needsApproval: false as const,
    };
  },

  /** Agency approves a client-prepared broadcast and sends via the client's number. */
  async approve(scope: ClientScope, broadcastId: string) {
    assertSeesAll(scope, 'a broadcast');
    await planService.assertFeature(scope.organizationId, 'broadcasts');
    const broadcast = await prisma.whatsAppBroadcast.findFirst({
      where: { id: broadcastId, ...scopeWhere(scope), status: 'pending_approval' },
      include: { recipients: true },
    });
    if (!broadcast) throw new HttpError(404, 'Pending broadcast not found');
    if (!broadcast.customerId) {
      throw new HttpError(400, 'Broadcast is not linked to a client');
    }

    // People may have sent STOP since the client prepared this broadcast.
    const pending = broadcast.recipients.filter((row) => row.status !== 'skipped_opted_out');
    const { optedOut } = await filterSendablePhones(
      scope.organizationId,
      pending.map((row) => row.phone)
    );
    const optedOutNow = new Set(optedOut);
    const recipients = broadcast.recipients.map((row) =>
      optedOutNow.has(row.phone) ? { ...row, status: 'skipped_opted_out' } : row
    );
    const sendableCount = recipients.filter((row) => row.status !== 'skipped_opted_out').length;
    if (sendableCount === 0) {
      throw new HttpError(400, 'All recipients have opted out of broadcasts');
    }
    const startOfDay = new Date(
      Date.UTC(
        new Date().getUTCFullYear(),
        new Date().getUTCMonth(),
        new Date().getUTCDate()
      )
    );
    const [customer, sendsUsedToday] = await Promise.all([
      prisma.socialCustomer.findFirst({
        where: {
          id: broadcast.customerId,
          organizationId: scope.organizationId,
          deletedAt: null,
        },
        select: { portalTabs: true },
      }),
      prisma.whatsAppMessage.count({
        where: {
          organizationId: scope.organizationId,
          direction: 'outbound',
          timestamp: { gte: startOfDay },
          conversation: { customerId: broadcast.customerId },
        },
      }),
    ]);
    const dailyCap = portalWhatsAppDailyCap(parsePortalTabsConfig(customer?.portalTabs));
    if (sendsUsedToday + sendableCount > dailyCap) {
      throw new HttpError(
        429,
        `Client daily WhatsApp send limit of ${dailyCap} would be exceeded (${sendsUsedToday} used, ${sendableCount} in this broadcast).`
      );
    }

    if (optedOutNow.size > 0) {
      await prisma.whatsAppBroadcastRecipient.updateMany({
        where: {
          broadcastId: broadcast.id,
          id: {
            in: pending.filter((row) => optedOutNow.has(row.phone)).map((row) => row.id),
          },
        },
        data: { status: 'skipped_opted_out' },
      });
    }
    // Only one approval can move it out of pending, so a double click never sends twice.
    const claimed = await prisma.whatsAppBroadcast.updateMany({
      where: { id: broadcast.id, organizationId: scope.organizationId, status: 'pending_approval' },
      data: { status: 'sending', recipientCount: sendableCount },
    });
    if (claimed.count === 0) {
      throw new HttpError(409, 'This broadcast was already approved or rejected');
    }

    const sendScope: ClientScope = {
      organizationId: scope.organizationId,
      customerIds: [broadcast.customerId],
    };
    const variables = variablesFromJson(broadcast.variables);
    const { sent, total } = await deliverBroadcast(
      sendScope,
      { ...broadcast, recipients },
      variables
    );
    const skippedOptedOut = recipients.length - sendableCount;

    return {
      id: broadcast.id,
      sent,
      total,
      skippedOptedOut,
      estimatedCostPaise: broadcast.estimatedCostPaise,
      consentAt: broadcast.consentAt?.toISOString() ?? null,
    };
  },

  /** Agency rejects a client-prepared broadcast (no Meta send). */
  async reject(scope: ClientScope, broadcastId: string) {
    assertSeesAll(scope, 'a broadcast');
    const updated = await prisma.whatsAppBroadcast.updateMany({
      where: { id: broadcastId, ...scopeWhere(scope), status: 'pending_approval' },
      data: { status: 'cancelled' },
    });
    if (updated.count === 0) throw new HttpError(404, 'Pending broadcast not found');
    return { id: broadcastId, status: 'cancelled' as const };
  },
};

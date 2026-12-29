import 'server-only';
import { decrypt } from '@/shared/lib/crypto';
import { prisma } from '@/shared/lib/prisma';
import { getServerEnv } from '@/shared/lib/env';
import {
  organizationScope,
  singleAssignedCustomerId,
  scopeWhere,
  type ClientScope,
} from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import { isWhatsAppUserId } from '../../config/whatsapp';
import type {
  SendWhatsAppInput,
  SendWhatsAppResult,
  WhatsAppChatMessage,
  WhatsAppConversationDetail,
  WhatsAppConversationItem,
  WhatsAppNumber,
  WhatsAppOverview,
  WhatsAppTemplate,
} from '../../types/whatsapp';
import { resolveAgencyNumber } from './agency-number';
import { outboundPreview, outboundSenderLabel } from './outbound-message';
import { isTemporaryGraphFailure } from './send-retry';
import { whatsappChatRepository } from './whatsapp-chat.repository';
import { podoCrmWhatsAppSyncService } from '../podocrm/podocrm-whatsapp-sync.service';
import {
  GraphApiError,
  graphGet,
  graphPost,
  type GraphConfig,
  type GraphList,
} from '../integrations/providers/meta/graph-client';

// Prefer a per-workspace Embedded Signup connection; fall back to the agency
// WHATSAPP_* env token only when no connection row exists.
// Free-form text only reaches people who messaged the number in the last 24 hours;
// everyone else needs an approved template.

interface GraphPhoneNumber {
  id: string;
  display_phone_number: string;
  verified_name: string;
  status?: string;
  quality_rating?: string;
  messaging_limit_tier?: string;
}

interface GraphTemplateComponent {
  type: 'HEADER' | 'BODY' | 'FOOTER' | 'BUTTONS';
  format?: string;
  text?: string;
  buttons?: { type: string; url?: string }[];
}

interface GraphTemplate {
  id: string;
  name: string;
  language: string;
  status: string;
  category: string;
  parameter_format?: 'POSITIONAL' | 'NAMED';
  components: GraphTemplateComponent[];
}

interface GraphSendResponse {
  contacts?: { input: string; wa_id: string }[];
  messages: { id: string }[];
}

interface Credentials {
  graph: GraphConfig;
  token: string;
  phoneNumberId: string;
  wabaId: string | undefined;
}

function envCredentials(): Credentials | null {
  const env = getServerEnv();
  if (!env.WHATSAPP_ACCESS_TOKEN || !env.WHATSAPP_PHONE_NUMBER_ID) {
    return null;
  }
  return {
    graph: { version: env.META_GRAPH_VERSION, appSecret: env.META_APP_SECRET || undefined },
    token: env.WHATSAPP_ACCESS_TOKEN,
    phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID,
    wabaId: env.WHATSAPP_WABA_ID || undefined,
  };
}

/** With `phoneNumberId`, only that number's own connection counts, never another one in scope. */
function connectionWhere(scope: ClientScope, phoneNumberId?: string | null) {
  return { ...scopeWhere(scope), ...(phoneNumberId ? { phoneNumberId } : {}) };
}

async function resolveCredentials(
  scope?: ClientScope,
  phoneNumberId?: string | null
): Promise<Credentials | null> {
  if (scope) {
    const connection = await prisma.socialWhatsAppConnection.findFirst({
      where: connectionWhere(scope, phoneNumberId),
    });
    if (connection) {
      const env = getServerEnv();
      return {
        graph: { version: env.META_GRAPH_VERSION, appSecret: env.META_APP_SECRET || undefined },
        token: decrypt(connection.accessToken),
        phoneNumberId: connection.phoneNumberId,
        wabaId: connection.wabaId,
      };
    }
    // Inbox / send stay locked until Embedded Signup — do not leak the agency env number.
    return null;
  }
  return envCredentials();
}

/**
 * Credentials of the organization's agency number (see agency-number.ts), never a client's.
 */
async function agencyCredentials(organizationId: string): Promise<Credentials | null> {
  const agency = await resolveAgencyNumber(organizationId);
  if (!agency) return null;
  const { connection } = agency;
  if (!connection) return envCredentials();
  const env = getServerEnv();
  return {
    graph: { version: env.META_GRAPH_VERSION, appSecret: env.META_APP_SECRET || undefined },
    token: decrypt(connection.accessToken),
    phoneNumberId: connection.phoneNumberId,
    wabaId: connection.wabaId,
  };
}

/** Meta refused free text because the 24-hour customer-care window is closed. */
export class WhatsAppWindowError extends HttpError {
  constructor() {
    super(
      422,
      'This person has not messaged you in the last 24 hours, so only a template can be sent to them.'
    );
  }
}

/** Meta could not take the message right now; the same send may work later. */
export class WhatsAppTemporaryError extends HttpError {
  readonly temporary = true;
}

// Cloud API error codes: https://developers.facebook.com/docs/whatsapp/cloud-api/support/error-codes
function toHttpError(error: unknown): unknown {
  if (!(error instanceof GraphApiError)) {
    return error;
  }
  if (error.isAuthError) {
    return new HttpError(
      503,
      'The WhatsApp token is expired or revoked. Generate a new one for the system user.'
    );
  }
  switch (error.code) {
    case 10:
    case 200:
      return new HttpError(
        403,
        'The token is missing whatsapp_business_messaging / whatsapp_business_management.'
      );
    case 131047:
      return new WhatsAppWindowError();
    case 131026:
      return new HttpError(422, 'Message could not be delivered. Check the number is on WhatsApp.');
    case 131030:
      return new HttpError(
        422,
        'This number is not in the allowed recipients list of the test number.'
      );
    case 132000:
      return new HttpError(422, 'The number of template variables does not match the template.');
    case 132001:
      return new HttpError(422, 'Template not found in this language, or not approved yet.');
    case 131056:
    case 130429:
    case 80007:
      return new WhatsAppTemporaryError(
        429,
        'WhatsApp rate limit reached. Try again in a few minutes.'
      );
  }
  if (isTemporaryGraphFailure(error.status, error.code)) {
    return new WhatsAppTemporaryError(502, `Meta: ${error.message}`);
  }
  return new HttpError(502, `Meta: ${error.message}`);
}

async function call<T>(request: () => Promise<T>): Promise<T> {
  try {
    return await request();
  } catch (error) {
    throw toHttpError(error);
  }
}

/** Placeholders like {{1}} or {{first_name}}, each once, in order of appearance. */
function placeholdersOf(text: string): string[] {
  const names = [...text.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((match) => match[1]);
  return [...new Set(names)];
}

function headerFormatOf(
  components: GraphTemplateComponent[]
): WhatsAppTemplate['headerFormat'] {
  const header = components.find((component) => component.type === 'HEADER');
  if (!header?.format) return null;
  if (header.format === 'TEXT') return 'TEXT';
  if (header.format === 'DOCUMENT') return 'DOCUMENT';
  if (header.format === 'IMAGE') return 'IMAGE';
  if (header.format === 'VIDEO') return 'VIDEO';
  if (header.format === 'LOCATION') return 'LOCATION';
  return null;
}

function buttonUrlParamCountOf(components: GraphTemplateComponent[]): number {
  const buttons = components.find((component) => component.type === 'BUTTONS')?.buttons ?? [];
  return buttons.filter((button) => button.url && placeholdersOf(button.url).length > 0).length;
}

function unsupportedReason(components: GraphTemplateComponent[]): string | null {
  const header = components.find((component) => component.type === 'HEADER');
  const format = headerFormatOf(components);
  if (format === 'IMAGE' || format === 'VIDEO' || format === 'LOCATION') {
    return `Needs a ${format.toLowerCase()} header`;
  }
  if (header?.text && placeholdersOf(header.text).length > 0) {
    return 'Header has variables';
  }
  // DOCUMENT headers and dynamic URL buttons are supported when the caller passes values.
  return null;
}

function toTemplate(template: GraphTemplate): WhatsAppTemplate {
  const body = template.components.find((component) => component.type === 'BODY')?.text ?? '';
  return {
    id: template.id,
    name: template.name,
    language: template.language,
    status: template.status,
    category: template.category,
    body,
    variables: placeholdersOf(body),
    parameterFormat: template.parameter_format ?? 'POSITIONAL',
    headerFormat: headerFormatOf(template.components),
    buttonUrlParamCount: buttonUrlParamCountOf(template.components),
    unsupportedReason: unsupportedReason(template.components),
  };
}

function toNumber(number: GraphPhoneNumber): WhatsAppNumber {
  return {
    id: number.id,
    displayPhoneNumber: number.display_phone_number,
    verifiedName: number.verified_name,
    status: number.status ?? 'UNKNOWN',
    qualityRating: number.quality_rating ?? 'UNKNOWN',
    messagingLimitTier: number.messaging_limit_tier ?? null,
  };
}

async function listTemplates({ graph, token, wabaId }: Credentials): Promise<WhatsAppTemplate[]> {
  if (!wabaId) {
    return [];
  }
  const result = await call(() =>
    graphGet<GraphList<GraphTemplate>>(graph, `${wabaId}/message_templates`, token, {
      fields: 'name,language,status,category,components,parameter_format',
      limit: 200,
    })
  );
  return result.data
    .map(toTemplate)
    .sort(
      (a, b) =>
        Number(b.status === 'APPROVED') - Number(a.status === 'APPROVED') ||
        a.name.localeCompare(b.name)
    );
}

function withinWindow(lastInboundAt: Date | null): boolean {
  if (!lastInboundAt) {
    return false;
  }
  return Date.now() - lastInboundAt.getTime() < 24 * 60 * 60 * 1000;
}

function toConversationItem(
  row: Awaited<ReturnType<typeof whatsappChatRepository.listConversations>>[number]
): WhatsAppConversationItem {
  return {
    id: row.id,
    waId: row.waId,
    contactName: row.contactName,
    lastMessageAt: row.lastMessageAt.toISOString(),
    lastInboundAt: row.lastInboundAt?.toISOString() ?? null,
    lastPreview: row.lastPreview,
    unreadCount: row.unreadCount,
    withinWindow: withinWindow(row.lastInboundAt),
    adHeadline: row.adSourceId ? row.adHeadline || 'WhatsApp ad' : null,
  };
}

function toChatMessage(
  row: Awaited<ReturnType<typeof whatsappChatRepository.listMessages>>[number]
): WhatsAppChatMessage {
  const source =
    row.source === 'customer' ||
    row.source === 'podosocial' ||
    row.source === 'podocrm' ||
    row.source === 'unknown'
      ? row.source
      : null;
  return {
    id: row.id,
    wamid: row.wamid,
    direction: row.direction === 'inbound' ? 'inbound' : 'outbound',
    type: row.type,
    body: row.body,
    status: row.status,
    source,
    senderLabel: row.senderLabel ?? null,
    timestamp: row.timestamp.toISOString(),
  };
}

/** Single selected client → that id; 'all' → null (agency-shared). */
function customerIdForWrite(scope: ClientScope): string | null {
  return singleAssignedCustomerId(scope);
}

async function recordOutbound(
  scope: ClientScope,
  to: string,
  body: string,
  messageId: string,
  waId: string | null,
  senderLabel: string,
  phoneNumberId: string,
  type: 'text' | 'template' = 'text'
) {
  const contactId = waId ?? to;
  const timestamp = new Date();
  const conversation = await whatsappChatRepository.upsertConversation({
    organizationId: scope.organizationId,
    customerId: customerIdForWrite(scope),
    waId: contactId,
    preview: body,
    timestamp,
    inbound: false,
  });
  return whatsappChatRepository.createMessage({
    organizationId: scope.organizationId,
    conversationId: conversation.id,
    wamid: messageId || null,
    direction: 'outbound',
    type,
    body,
    status: 'sent',
    source: 'podosocial',
    senderLabel,
    phoneNumberId,
    timestamp,
  });
}

export const whatsappService = {
  isConfigured(): boolean {
    return Boolean(envCredentials());
  },

  /** True when this scope can send, optionally from one given number. */
  async isConfiguredForScope(scope: ClientScope, phoneNumberId?: string | null): Promise<boolean> {
    const connection = await prisma.socialWhatsAppConnection.findFirst({
      where: connectionWhere(scope, phoneNumberId),
      select: { id: true },
    });
    return Boolean(connection);
  },

  async overview(scope: ClientScope): Promise<WhatsAppOverview> {
    const creds = await resolveCredentials(scope);
    if (!creds) {
      return {
        configured: false,
        number: null,
        templates: [],
        templatesAvailable: false,
      };
    }
    const [number, templates] = await Promise.all([
      call(() =>
        graphGet<GraphPhoneNumber>(creds.graph, creds.phoneNumberId, creds.token, {
          fields: 'display_phone_number,verified_name,status,quality_rating,messaging_limit_tier',
        })
      ),
      listTemplates(creds),
    ]);
    return {
      configured: true,
      number: toNumber(number),
      templates,
      templatesAvailable: Boolean(creds.wabaId),
    };
  },

  async listConversations(scope: ClientScope): Promise<WhatsAppConversationItem[]> {
    const rows = await whatsappChatRepository.listConversations(scope);
    return rows.map(toConversationItem);
  },

  async getConversation(
    scope: ClientScope,
    conversationId: string
  ): Promise<WhatsAppConversationDetail> {
    const conversation = await whatsappChatRepository.findConversationById(scope, conversationId);
    if (!conversation) {
      throw new HttpError(404, 'Conversation not found');
    }
    await whatsappChatRepository.markRead(scope, conversationId);
    const messages = await whatsappChatRepository.listMessages(
      scope.organizationId,
      conversationId
    );
    return {
      conversation: toConversationItem({ ...conversation, unreadCount: 0 }),
      messages: messages.map(toChatMessage),
    };
  },

  /** Templates of the number connected for this scope; empty when nothing is connected. */
  async templates(scope: ClientScope): Promise<WhatsAppTemplate[]> {
    const creds = await resolveCredentials(scope);
    return creds ? listTemplates(creds) : [];
  },

  /** Chat with one contact, without marking it read. Null when there is no chat yet. */
  async conversationByWaId(
    organizationId: string,
    waId: string
  ): Promise<WhatsAppConversationDetail | null> {
    const conversation = await whatsappChatRepository.findConversation(organizationId, waId);
    if (!conversation) return null;
    const messages = await whatsappChatRepository.listMessages(organizationId, conversation.id);
    return {
      conversation: toConversationItem(conversation),
      messages: messages.map(toChatMessage),
    };
  },

  /** `fromPhoneNumberId` pins the business number, e.g. to answer from the one messaged. */
  async send(
    scope: ClientScope,
    input: SendWhatsAppInput,
    options?: { senderName?: string | null; fromPhoneNumberId?: string | null }
  ): Promise<SendWhatsAppResult> {
    const creds = await resolveCredentials(scope, options?.fromPhoneNumberId);
    if (!creds) {
      throw new HttpError(400, 'Connect WhatsApp first before sending messages.');
    }
    if (input.type === 'text' && !isWhatsAppUserId(input.to)) {
      // Meta takes a late text and drops it afterwards, so it would look sent.
      const chat = await whatsappChatRepository.findConversation(scope.organizationId, input.to);
      if (!withinWindow(chat?.lastInboundAt ?? null)) throw new WhatsAppWindowError();
    }
    return (await dispatch(creds, scope, input, options)).result;
  },

  async agencyConfigured(organizationId: string): Promise<boolean> {
    return Boolean(await agencyCredentials(organizationId));
  },

  async agencyTemplates(organizationId: string): Promise<WhatsAppTemplate[]> {
    const creds = await agencyCredentials(organizationId);
    return creds ? listTemplates(creds) : [];
  },

  /** Send from the agency number; the chat is not attached to any client's inbox. */
  async sendFromAgency(
    organizationId: string,
    input: SendWhatsAppInput,
    options?: { senderName?: string | null }
  ) {
    const creds = await agencyCredentials(organizationId);
    if (!creds) {
      throw new HttpError(422, 'The agency WhatsApp number is not set up');
    }
    return dispatch(creds, organizationScope(organizationId), input, options, input.type);
  },
};

async function dispatch(
  creds: Credentials,
  scope: ClientScope,
  input: SendWhatsAppInput,
  options?: { senderName?: string | null },
  recordType?: 'text' | 'template'
) {
  if (isWhatsAppUserId(input.to)) {
    throw new HttpError(
      422,
      'WhatsApp hides the phone number of this person, so messages cannot be sent from here yet.'
    );
  }
  const message =
    input.type === 'text'
      ? { type: 'text', text: { body: input.text, preview_url: true } }
      : { type: 'template', template: await templatePayload(creds, input) };

  const response = await call(() =>
    graphPost<GraphSendResponse>(creds.graph, `${creds.phoneNumberId}/messages`, creds.token, {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: input.to,
      ...message,
    })
  );
  const result = {
    messageId: response.messages[0]?.id ?? '',
    waId: response.contacts?.[0]?.wa_id ?? null,
  };

  const preview = outboundPreview(input);
  const senderLabel = outboundSenderLabel(options?.senderName);
  const stored = await recordOutbound(
    scope,
    input.to,
    preview,
    result.messageId,
    result.waId,
    senderLabel,
    creds.phoneNumberId,
    recordType
  );

  void podoCrmWhatsAppSyncService.echoOutbound(scope.organizationId, {
    phoneNumberId: creds.phoneNumberId,
    wamid: result.messageId,
    to: result.waId ?? input.to,
    type: input.type,
    text: input.type === 'text' ? input.text : undefined,
    templateName: input.type === 'template' ? input.templateName : undefined,
    language: input.type === 'template' ? input.language : undefined,
    sender: senderLabel,
  });

  return { result, message: stored };
}

async function templatePayload(
  creds: Credentials,
  input: Extract<SendWhatsAppInput, { type: 'template' }>
) {
  // With the WABA id we can check the template up front and get named parameters right.
  const template = (await listTemplates(creds)).find(
    (item) => item.name === input.templateName && item.language === input.language
  );
  if (creds.wabaId && !template) {
    throw new HttpError(404, 'Template not found');
  }
  if (template) {
    if (template.status !== 'APPROVED') {
      throw new HttpError(422, `Template is ${template.status.toLowerCase()}, not approved`);
    }
    if (template.unsupportedReason) {
      throw new HttpError(
        422,
        `This template can't be sent from here yet: ${template.unsupportedReason}`
      );
    }
    if (template.variables.length !== input.variables.length) {
      throw new HttpError(400, `This template needs ${template.variables.length} variable(s)`);
    }
    if (template.headerFormat === 'DOCUMENT' && !input.headerDocumentUrl) {
      throw new HttpError(400, 'This template needs a document URL for the header');
    }
    if (
      template.buttonUrlParamCount > 0 &&
      (input.buttonUrlParams?.length ?? 0) !== template.buttonUrlParamCount
    ) {
      throw new HttpError(
        400,
        `This template needs ${template.buttonUrlParamCount} button URL value(s)`
      );
    }
  }

  const named = template?.parameterFormat === 'NAMED';
  const bodyParameters = input.variables.map((text, index) => ({
    type: 'text',
    text,
    ...(named ? { parameter_name: template!.variables[index] } : {}),
  }));

  const components: Record<string, unknown>[] = [];
  if (input.headerDocumentUrl) {
    components.push({
      type: 'header',
      parameters: [
        {
          type: 'document',
          document: {
            link: input.headerDocumentUrl,
            ...(input.headerDocumentFilename
              ? { filename: input.headerDocumentFilename }
              : {}),
          },
        },
      ],
    });
  }
  if (bodyParameters.length) {
    components.push({ type: 'body', parameters: bodyParameters });
  }
  for (const [index, text] of (input.buttonUrlParams ?? []).entries()) {
    components.push({
      type: 'button',
      sub_type: 'url',
      index: String(index),
      parameters: [{ type: 'text', text }],
    });
  }

  return {
    name: input.templateName,
    language: { code: input.language },
    ...(components.length ? { components } : {}),
  };
}

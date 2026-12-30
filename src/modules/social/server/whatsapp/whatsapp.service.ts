import 'server-only';
import type { SocialWhatsAppConnection, WhatsAppConversation } from '@/generated/prisma/client';
import { decrypt } from '@/shared/lib/crypto';
import { prisma } from '@/shared/lib/prisma';
import { getServerEnv } from '@/shared/lib/env';
import {
  customerIdAllowed,
  isConcreteCustomerIds,
  organizationScope,
  scopeWhere,
  type ClientScope,
} from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import { assertMayGive, isRestrictedAnywhere } from '@/shared/server/own-scope';
import { isWhatsAppUserId } from '../../config/whatsapp';
import { isCallPreview } from '../../config/whatsapp-calls';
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
import type { SavedInfo } from '../../types/ads';
import type {
  CallFileState,
  WhatsAppCallItem,
  WhatsAppCallStatus,
} from '../../types/whatsapp-calls';
import { graphErrorText } from '../analytics/insight-rows';
import { assertInboxAssignee } from '../inbox/inbox-members';
import { readSaved, refreshSaved } from '../saved-answers/saved-answer';
import { resolveAgencyNumber } from './agency-number';
import { outboundPreview, outboundSenderLabel } from './outbound-message';
import { assertMayWrite, keepStartedChat } from './own-chat';
import {
  isTemplateRefused,
  isTemporaryGraphFailure,
  isTemporarySendError,
  isUnknownGraphAnswer,
  UNCONFIRMED_SEND,
} from './send-retry';
import { callSummarySchema } from './whatsapp-call.schema';
import { numberToCallFrom } from './whatsapp-call.number';
import { whatsappChatRepository } from './whatsapp-chat.repository';
import { windowStart } from './whatsapp-window';
import {
  allowRefresh,
  bothSaved,
  changeSavedTemplates,
  markWhatsAppOld,
  READ_LOCK_MS,
  savedForPage,
  TEMPLATES_FRESH_MS,
  TEMPLATES_JUST_READ_MS,
  TOKEN_DEAD,
  whatsAppRef,
  type WhatsAppSavedAccount,
} from './whatsapp-saved';
import { crmChatLink } from '../podocrm/crm-chat-link';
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

interface TemplateCredentials extends WhatsAppSavedAccount {
  graph: GraphConfig;
  token: string;
}

export interface Credentials extends TemplateCredentials {
  phoneNumberId: string;
  /** The client of the number: what it sends goes into that client's chat. */
  customerId: string | null;
}

function graphConfig(): GraphConfig {
  const env = getServerEnv();
  return { version: env.META_GRAPH_VERSION, appSecret: env.META_APP_SECRET || undefined };
}

function envCredentials(organizationId: string): Credentials | null {
  const env = getServerEnv();
  if (!env.WHATSAPP_ACCESS_TOKEN || !env.WHATSAPP_PHONE_NUMBER_ID) {
    return null;
  }
  return {
    organizationId,
    savedId: env.WHATSAPP_PHONE_NUMBER_ID,
    graph: graphConfig(),
    token: env.WHATSAPP_ACCESS_TOKEN,
    phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID,
    customerId: null,
    wabaId: env.WHATSAPP_WABA_ID || undefined,
  };
}

/** With `phoneNumberId`, only that number's own connection counts, never another one in scope. */
function connectionWhere(scope: ClientScope, phoneNumberId?: string | null) {
  return { ...scopeWhere(scope), ...(phoneNumberId ? { phoneNumberId } : {}) };
}

function connectionCredentials(connection: SocialWhatsAppConnection): Credentials {
  return {
    organizationId: connection.organizationId,
    savedId: connection.id,
    graph: graphConfig(),
    token: decrypt(connection.accessToken),
    phoneNumberId: connection.phoneNumberId,
    customerId: connection.customerId,
    wabaId: connection.wabaId,
  };
}

async function resolveCredentials(
  scope: ClientScope,
  phoneNumberId?: string | null
): Promise<Credentials | null> {
  const connection = await prisma.socialWhatsAppConnection.findFirst({
    where: connectionWhere(scope, phoneNumberId),
  });
  // Inbox / send stay locked until Embedded Signup — do not leak the agency env number.
  return connection && connectionCredentials(connection);
}

/** What the app needs to act on one connected number; null when it is not connected any more. */
export async function numberCredentials(
  organizationId: string,
  phoneNumberId: string
): Promise<Credentials | null> {
  const connection = await prisma.socialWhatsAppConnection.findFirst({
    where: { organizationId, phoneNumberId },
  });
  return connection && connectionCredentials(connection);
}

/**
 * Credentials of the organization's agency number (see agency-number.ts), never a client's.
 */
async function agencyCredentials(organizationId: string): Promise<Credentials | null> {
  const agency = await resolveAgencyNumber(organizationId);
  if (!agency) return null;
  const { connection } = agency;
  return connection ? connectionCredentials(connection) : envCredentials(organizationId);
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

/** The template or its values do not fit, said by Meta or by our check: nothing was sent. */
class WhatsAppTemplateError extends HttpError {
  readonly templateRefused = true;
}

/** No clear answer of Meta: the message may have been sent, so nobody sends it again by itself. */
class WhatsAppUnconfirmedError extends HttpError {
  readonly unconfirmed = true;
}

// Cloud API error codes: https://developers.facebook.com/docs/whatsapp/cloud-api/support/error-codes
function toHttpError(error: unknown): unknown {
  if (!(error instanceof GraphApiError)) {
    return error;
  }
  if (error.isAuthError) {
    return new HttpError(503, TOKEN_DEAD);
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
      return new WhatsAppTemplateError(
        422,
        'The number of template variables does not match the template.'
      );
    case 132001:
      return new WhatsAppTemplateError(
        422,
        'Template not found in this language, or not approved yet.'
      );
    case 131056:
    case 130429:
    case 80007:
      return new WhatsAppTemporaryError(
        429,
        'WhatsApp rate limit reached. Try again in a few minutes.'
      );
  }
  if (isTemporaryGraphFailure(error.status, error.code)) {
    return new WhatsAppTemporaryError(502, `Meta: ${graphErrorText(error)}`);
  }
  if (isTemplateRefusal(error)) {
    return new WhatsAppTemplateError(502, `Meta: ${graphErrorText(error)}`);
  }
  return new HttpError(502, `Meta: ${graphErrorText(error)}`);
}

/** 132000 to 132999: not found, paused, switched off, or its values do not fit. */
function isTemplateRefusal(error: unknown): boolean {
  return (
    error instanceof GraphApiError &&
    error.code !== undefined &&
    Math.floor(error.code / 1000) === 132
  );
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

function headerFormatOf(components: GraphTemplateComponent[]): WhatsAppTemplate['headerFormat'] {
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

async function listTemplates({
  graph,
  token,
  wabaId,
}: TemplateCredentials): Promise<WhatsAppTemplate[]> {
  if (!wabaId) {
    return [];
  }
  const result = await call(() =>
    graphGet<GraphList<GraphTemplate>>(graph, `${wabaId}/message_templates`, token, {
      fields: 'name,language,status,category,components,parameter_format',
      limit: 200,
    })
  );
  return sortTemplates(result.data.map(toTemplate));
}

function sortTemplates(templates: WhatsAppTemplate[]): WhatsAppTemplate[] {
  return templates.sort(
    (a, b) =>
      Number(b.status === 'APPROVED') - Number(a.status === 'APPROVED') ||
      a.name.localeCompare(b.name)
  );
}

async function readNumber(creds: Credentials): Promise<WhatsAppNumber> {
  return toNumber(
    await call(() =>
      graphGet<GraphPhoneNumber>(creds.graph, creds.phoneNumberId, creds.token, {
        fields: 'display_phone_number,verified_name,status,quality_rating,messaging_limit_tier',
      })
    )
  );
}

export interface TemplateOptions {
  /** The Refresh button. */
  fresh?: boolean;
  /** For a send of this template, see `templatesForSend`. */
  sending?: { name: string; language: string };
}

async function templatesFor(
  creds: TemplateCredentials,
  { fresh, sending }: TemplateOptions = {}
): Promise<{ templates: WhatsAppTemplate[]; saved: SavedInfo | null }> {
  if (!creds.wabaId) return { templates: [], saved: null };
  if (sending) return { ...(await templatesForSend(creds, sending)), saved: null };
  const { payload, saved } = await savedForPage(creds, 'templates', () => listTemplates(creds), {
    fresh,
  });
  return { templates: payload, saved };
}

/** Asks Meta and saves the list. When it cannot be saved, the caller still gets what Meta said. */
async function readTemplates(
  creds: TemplateCredentials,
  pick: (newest: WhatsAppTemplate[], saved: WhatsAppTemplate[] | null) => WhatsAppTemplate[] = (
    newest
  ) => newest
): Promise<WhatsAppTemplate[]> {
  let live: WhatsAppTemplate[] | undefined;
  const { ran, error } = await refreshSaved(
    whatsAppRef(creds, 'templates'),
    async (saved: WhatsAppTemplate[] | null) => (live = pick(await listTemplates(creds), saved)),
    { lockMs: READ_LOCK_MS }
  );
  if (live) return live;
  if (ran && error) throw error;
  // Somebody else is reading it now.
  return listTemplates(creds);
}

/**
 * The saved list while it is at most an hour old and has the template as approved; else Meta is asked
 * once. When Meta cannot be asked then, nothing is sent. `old`: Meta may know better by now, so a
 * refusal of the template is worth one more look, see `sendTemplate`.
 */
async function templatesForSend(
  creds: TemplateCredentials,
  { name, language }: { name: string; language: string }
): Promise<{ templates: WhatsAppTemplate[]; old: boolean }> {
  const { payload, readAt } = await readSaved<WhatsAppTemplate[]>(whatsAppRef(creds, 'templates'));
  const age = readAt ? Date.now() - readAt.getTime() : Infinity;
  if (payload && age <= TEMPLATES_FRESH_MS) {
    const approved = payload.some(
      (item) => item.name === name && item.language === language && item.status === 'APPROVED'
    );
    const old = age >= TEMPLATES_JUST_READ_MS;
    if (approved || !old) return { templates: payload, old };
  }
  return { templates: await readTemplates(creds), old: false };
}

function withinWindow(lastInboundAt: Date | null): boolean {
  if (!lastInboundAt) {
    return false;
  }
  return Date.now() - lastInboundAt.getTime() < 24 * 60 * 60 * 1000;
}

/**
 * A chat for the client portal, which does not show calls: with its last message on top. Null when it
 * holds nothing but calls. Only chats that end with a call need a look at their messages.
 */
async function withoutCalls<T extends WhatsAppConversation>(row: T): Promise<T | null> {
  const chat = { ...row, unreadCount: Math.max(0, row.unreadCount - row.unreadCalls) };
  if (!isCallPreview(row.lastPreview)) return chat;
  const message = await whatsappChatRepository.lastMessage(row.id);
  return (
    message && {
      ...chat,
      lastPreview: message.body.slice(0, 500),
      lastMessageAt: message.timestamp,
    }
  );
}

function toConversationItem(
  row: WhatsAppConversation & {
    assignee?: { name: string } | null;
    customer?: { name: string } | null;
  }
): WhatsAppConversationItem {
  const windowFrom = windowStart(row);
  return {
    id: row.id,
    waId: row.waId,
    contactName: row.contactName,
    lastMessageAt: row.lastMessageAt.toISOString(),
    lastInboundAt: windowFrom?.toISOString() ?? null,
    lastPreview: row.lastPreview,
    unreadCount: row.unreadCount,
    withinWindow: withinWindow(windowFrom),
    adHeadline: row.adSourceId ? row.adHeadline || 'WhatsApp ad' : null,
    viaCrm: row.crmNumberId !== '',
    clientId: row.customerId,
    clientName: row.customer?.name ?? null,
    assigneeId: row.assigneeId,
    assigneeName: row.assignee?.name ?? null,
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

/** `pending` also between the end of the call and the event that the file is there. */
function fileState(asked: boolean, state: string | null): CallFileState | null {
  if (!asked) return null;
  return (state as CallFileState | null) ?? 'pending';
}

function toCallItem(
  row: Awaited<ReturnType<typeof whatsappChatRepository.listCalls>>[number]
): WhatsAppCallItem {
  return {
    id: row.id,
    direction: row.direction === 'inbound' ? 'inbound' : 'outbound',
    status: row.status as WhatsAppCallStatus,
    startedAt: row.startedAt.toISOString(),
    durationSec: row.durationSec,
    person: (row.direction === 'inbound' ? row.answeredBy : row.startedBy)?.name ?? null,
    recording: fileState(row.recordingAsked, row.recordingState),
    transcript: fileState(row.transcriptAsked, row.transcriptState),
    summary: callSummarySchema.safeParse(row.summary).data ?? null,
  };
}

/** The number whose chats PodoCRM brings to a client in this scope. */
async function crmNumberFor(scope: ClientScope): Promise<WhatsAppOverview['crmNumber']> {
  const link = await prisma.socialPodoCrmWhatsAppSync.findUnique({
    where: { organizationId: scope.organizationId },
    select: { chatCustomerId: true, chatNumberPhone: true, chatNumberName: true },
  });
  if (!link?.chatCustomerId || !customerIdAllowed(scope, link.chatCustomerId)) return null;
  return {
    displayPhoneNumber: link.chatNumberPhone ?? 'the PodoCRM number',
    verifiedName: link.chatNumberName ?? 'PodoCRM',
  };
}

/**
 * Where an answer in a chat goes out from: the number that the person last wrote to, or another one
 * of the same client. A chat without a client is on the workspace's own number, which has no
 * `scope`. Null when there is none; another client's number is never used instead.
 */
async function answeringNumber(
  scope: ClientScope,
  chat: { id: string; customerId: string | null }
): Promise<{ scope?: ClientScope; phoneNumberId?: string; displayPhone: string | null } | null> {
  const number = await whatsappChatRepository.lastInboundNumber(chat.id);
  const select = { phoneNumberId: true, displayPhone: true } as const;
  const find = (within: ClientScope, phoneNumberId?: string) =>
    prisma.socialWhatsAppConnection.findFirst({
      where: connectionWhere(within, phoneNumberId),
      select,
    });
  if (chat.customerId) {
    const own: ClientScope = { ...scope, customerIds: [chat.customerId] };
    const connection = (number && (await find(own, number))) || (await find(own));
    return connection && { scope: own, ...connection };
  }
  const connection = number ? await find(scope, number) : null;
  if (connection) return { scope, ...connection };
  const agency = await resolveAgencyNumber(scope.organizationId);
  if (!agency || (number && number !== agency.phoneNumberId)) return null;
  return { displayPhone: agency.connection?.displayPhone ?? null };
}

async function recordOutbound(
  creds: Credentials,
  to: string,
  body: string,
  messageId: string,
  waId: string | null,
  senderLabel: string,
  type: 'text' | 'template' | 'interactive' = 'text'
) {
  const { organizationId, phoneNumberId } = creds;
  const contactId = waId ?? to;
  const timestamp = new Date();
  const crm = await crmChatLink(phoneNumberId, organizationId);
  const conversation = await whatsappChatRepository.upsertConversation({
    organizationId,
    customerId: crm ? crm.customerId : creds.customerId,
    waId: contactId,
    preview: body,
    timestamp,
    inbound: false,
    crmNumberId: crm?.crmNumberId,
  });
  return whatsappChatRepository.createMessage({
    organizationId,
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
    const env = getServerEnv();
    return Boolean(env.WHATSAPP_ACCESS_TOKEN && env.WHATSAPP_PHONE_NUMBER_ID);
  },

  /** True when this scope can send, optionally from one given number. */
  async isConfiguredForScope(scope: ClientScope, phoneNumberId?: string | null): Promise<boolean> {
    const connection = await prisma.socialWhatsAppConnection.findFirst({
      where: connectionWhere(scope, phoneNumberId),
      select: { id: true },
    });
    return Boolean(connection);
  },

  async overview(
    scope: ClientScope,
    { fresh }: { fresh?: boolean } = {}
  ): Promise<WhatsAppOverview> {
    const [creds, crmNumber] = await Promise.all([resolveCredentials(scope), crmNumberFor(scope)]);
    if (!creds) {
      return {
        configured: false,
        number: null,
        templates: [],
        templatesAvailable: false,
        saved: null,
        crmNumber,
      };
    }
    const [number, list] = await Promise.all([
      savedForPage(creds, 'number', () => readNumber(creds), { fresh }),
      templatesFor(creds, { fresh }),
    ]);
    return {
      configured: true,
      number: number.payload,
      templates: list.templates,
      templatesAvailable: Boolean(creds.wabaId),
      saved: list.saved ? bothSaved(number.saved, list.saved) : number.saved,
      crmNumber,
    };
  },

  /** True when this scope has chats to show: from a connected number, or from PodoCRM. */
  async hasInbox(scope: ClientScope): Promise<boolean> {
    return (
      this.isConfigured() ||
      (await this.isConfiguredForScope(scope)) ||
      Boolean(await crmNumberFor(scope))
    );
  },

  /**
   * True when PodoCRM shows the chats of this scope's number here. It answers and follows up there,
   * so nothing automatic goes out from here.
   */
  async crmAnswersFor(scope: ClientScope): Promise<boolean> {
    const connection = await prisma.socialWhatsAppConnection.findFirst({
      where: connectionWhere(scope),
      select: { phoneNumberId: true },
    });
    return Boolean(await crmChatLink(connection?.phoneNumberId, scope.organizationId));
  },

  /** `ownOnly` leaves out the chats that PodoCRM brings, e.g. for the client portal. */
  async listConversations(
    scope: ClientScope,
    options?: { ownOnly?: boolean }
  ): Promise<WhatsAppConversationItem[]> {
    const rows = await whatsappChatRepository.listConversations(scope, options);
    if (!options?.ownOnly) return rows.map(toConversationItem);
    const shown = await Promise.all(rows.map(withoutCalls));
    return shown
      .filter((row) => row !== null)
      .sort((a, b) => b.lastMessageAt.getTime() - a.lastMessageAt.getTime())
      .map(toConversationItem);
  },

  async getConversation(
    scope: ClientScope,
    conversationId: string,
    options?: { ownOnly?: boolean }
  ): Promise<WhatsAppConversationDetail> {
    const conversation = await whatsappChatRepository.findConversationById(
      scope,
      conversationId,
      options
    );
    if (!conversation) {
      throw new HttpError(404, 'Conversation not found');
    }
    await whatsappChatRepository.markRead(scope, conversationId);
    const messages = await whatsappChatRepository.listMessages(
      scope.organizationId,
      conversationId,
      { forClient: isConcreteCustomerIds(scope.customerIds) ? conversation.customerId : null }
    );
    // The client portal does not show calls.
    const calls = options?.ownOnly ? [] : await whatsappChatRepository.listCalls(conversationId);
    const shown = options?.ownOnly ? await withoutCalls(conversation) : conversation;
    return {
      conversation: toConversationItem({
        ...(shown ?? { ...conversation, lastPreview: null }),
        unreadCount: 0,
      }),
      messages: messages.map(toChatMessage),
      calls: calls.map(toCallItem),
      replyNumber: (await answeringNumber(scope, conversation))?.displayPhone ?? null,
      canCall: !options?.ownOnly && Boolean(await numberToCallFrom(conversation)),
    };
  },

  /** Gives a chat to someone who may open that client's inbox, or to nobody. */
  async assign(
    scope: ClientScope,
    conversationId: string,
    assigneeId: string | null
  ): Promise<WhatsAppConversationItem> {
    const chat = await whatsappChatRepository.findConversationById(scope, conversationId);
    if (!chat) throw new HttpError(404, 'Conversation not found');
    if (assigneeId) {
      await assertInboxAssignee(scope.organizationId, assigneeId, [chat.customerId]);
    } else {
      assertMayGive(scope, [chat.customerId], null);
    }
    await whatsappChatRepository.setAssignee(scope, conversationId, assigneeId);
    // Someone who sees only their own just gave it away: they still get the answer.
    const saved = await whatsappChatRepository.findConversationById(
      { ...scope, viewer: undefined },
      conversationId
    );
    if (!saved) throw new HttpError(404, 'Conversation not found');
    return toConversationItem(saved);
  },

  /** Sends an answer in one chat to its person, from the number that they wrote to. */
  async reply(
    scope: ClientScope,
    conversationId: string,
    input: SendWhatsAppInput,
    options?: SendOptions
  ): Promise<SendWhatsAppResult> {
    const chat = await whatsappChatRepository.findConversationById(scope, conversationId);
    if (!chat) throw new HttpError(404, 'Conversation not found');
    const from = await answeringNumber(scope, chat);
    if (!from) {
      throw new HttpError(422, 'The number that this person wrote to is no longer connected here.');
    }
    const answer = { ...input, to: chat.waId };
    if (from.scope) {
      return this.send(from.scope, answer, { ...options, fromPhoneNumberId: from.phoneNumberId });
    }
    if (answer.type === 'text' && !withinWindow(chat.lastInboundAt)) {
      throw new WhatsAppWindowError();
    }
    return (await this.sendFromAgency(scope.organizationId, answer, options)).result;
  },

  /** Templates of the number connected for this scope; empty when nothing is connected. */
  async templates(scope: ClientScope, options?: TemplateOptions): Promise<WhatsAppTemplate[]> {
    const creds = await resolveCredentials(scope);
    return creds ? (await templatesFor(creds, options)).templates : [];
  },

  /** The saved templates of an account that was found through the client scope. */
  accountTemplates(
    account: WhatsAppSavedAccount & { token: string },
    options: { fresh?: boolean } = {}
  ) {
    return templatesFor({ ...account, graph: graphConfig() }, options);
  },

  /**
   * After a template was created or deleted: Meta's new list is saved at once, with that change also
   * when Meta's list does not have it yet. Never throws.
   */
  async refreshTemplates(
    account: WhatsAppSavedAccount & { token: string },
    changed: { created: GraphTemplate } | { deleted: string }
  ): Promise<void> {
    if (!account.wabaId) return;
    /** The same array when the change is in it already. */
    const change = (templates: WhatsAppTemplate[]) => {
      if ('deleted' in changed) {
        const kept = templates.filter(({ name }) => name !== changed.deleted);
        return kept.length === templates.length ? templates : kept;
      }
      const created = toTemplate(changed.created);
      const known = templates.some(
        ({ name, language }) => name === created.name && language === created.language
      );
      return known ? templates : sortTemplates([...templates, created]);
    };
    try {
      // Also for the other numbers of this WhatsApp Business account, which have their own copy.
      await changeSavedTemplates(account.wabaId, change);
      await readTemplates({ ...account, graph: graphConfig() }, (newest, saved) =>
        // A list that lags may miss an earlier change too, so then the saved one stays.
        change(newest) === newest ? newest : change(saved ?? newest)
      );
      await allowRefresh(account, 'templates');
    } catch (error) {
      console.warn(`[whatsapp] templates not read again: ${graphErrorText(error)}`);
    }
  },

  /** Chat with one contact, without marking it read. Null when there is no chat yet. */
  async conversationByWaId(
    organizationId: string,
    waId: string,
    customerId: string | null
  ): Promise<WhatsAppConversationDetail | null> {
    const conversation = await whatsappChatRepository.findClientChat(
      organizationId,
      waId,
      customerId
    );
    if (!conversation) return null;
    const messages = await whatsappChatRepository.listMessages(organizationId, conversation.id, {
      forClient: customerId,
    });
    return {
      conversation: toConversationItem(conversation),
      messages: messages.map(toChatMessage),
    };
  },

  /** `fromPhoneNumberId` pins the business number, e.g. to answer from the one messaged. */
  async send(
    scope: ClientScope,
    input: SendWhatsAppInput,
    options?: SendOptions & { fromPhoneNumberId?: string | null }
  ): Promise<SendWhatsAppResult> {
    const creds = await resolveCredentials(scope, options?.fromPhoneNumberId);
    if (!creds) {
      throw new HttpError(400, 'Connect WhatsApp first before sending messages.');
    }
    const ownOnly = isRestrictedAnywhere(scope);
    if ((input.type === 'text' || ownOnly) && !isWhatsAppUserId(input.to)) {
      const crm = await crmChatLink(creds.phoneNumberId, scope.organizationId);
      const customerId = crm ? crm.customerId : creds.customerId;
      await assertMayWrite(scope, { customerId, waId: input.to });
      if (input.type === 'text') {
        const chat = await whatsappChatRepository.findSendChat(
          scope.organizationId,
          input.to,
          customerId,
          crm?.crmNumberId
        );
        // Meta takes a late text and drops it afterwards, so it would look sent. It counts the hours
        // for each of our numbers by itself.
        const open =
          chat &&
          withinWindow(windowStart(chat)) &&
          withinWindow(await whatsappChatRepository.lastInboundAt(chat.id, creds.phoneNumberId));
        if (!open) throw new WhatsAppWindowError();
      }
      if (ownOnly) {
        const { result, message } = await dispatch(creds, scope, input, options);
        await keepStartedChat(scope, customerId, message.id);
        return result;
      }
    }
    return (await dispatch(creds, scope, input, options)).result;
  },

  /** Asks someone in a chat whether the number may call them. Only within the 24-hour window. */
  async askToCall(
    creds: Credentials,
    chat: Pick<WhatsAppConversation, 'id' | 'waId' | 'lastInboundAt' | 'lastCallAt'>,
    text: string,
    senderName: string | null
  ): Promise<void> {
    const open =
      withinWindow(windowStart(chat)) &&
      withinWindow(await whatsappChatRepository.lastInboundAt(chat.id, creds.phoneNumberId));
    if (!open) {
      throw new HttpError(
        422,
        'This person has not written or called in the last 24 hours, so they can’t be asked now.'
      );
    }
    const response = await call(() =>
      postMessage(creds, chat.waId, {
        type: 'interactive',
        interactive: {
          type: 'call_permission_request',
          action: { name: 'call_permission_request' },
          body: { text },
        },
      })
    );
    await recordOutbound(
      creds,
      chat.waId,
      `Asked to call: ${text}`,
      response.messages[0]?.id ?? '',
      response.contacts?.[0]?.wa_id ?? null,
      outboundSenderLabel(senderName),
      'interactive'
    );
  },

  async agencyConfigured(organizationId: string): Promise<boolean> {
    return Boolean(await agencyCredentials(organizationId));
  },

  async agencyTemplates(
    organizationId: string,
    options?: TemplateOptions
  ): Promise<WhatsAppTemplate[]> {
    return (await this.agencyTemplateList(organizationId, options)).templates;
  },

  /** The same, with the age of the list for the page. */
  async agencyTemplateList(
    organizationId: string,
    options?: TemplateOptions
  ): Promise<{ templates: WhatsAppTemplate[]; saved: SavedInfo | null }> {
    const creds = await agencyCredentials(organizationId);
    return creds ? templatesFor(creds, options) : { templates: [], saved: null };
  },

  /** Send from the agency number; the chat is not attached to any client's inbox. */
  async sendFromAgency(organizationId: string, input: SendWhatsAppInput, options?: SendOptions) {
    const creds = await agencyCredentials(organizationId);
    if (!creds) {
      throw new HttpError(422, 'The agency WhatsApp number is not set up');
    }
    return dispatch(creds, organizationScope(organizationId), input, options, input.type);
  },
};

type TemplateInput = Extract<SendWhatsAppInput, { type: 'template' }>;
export type TemplateValues = Pick<TemplateInput, 'variables' | 'buttonUrlParams'>;

export interface SendOptions {
  senderName?: string | null;
  /** The values of this person for the template as it is at Meta now, see `sendTemplate`. */
  valuesFor?: (template: WhatsAppTemplate) => TemplateValues;
}

async function postMessage(
  creds: Credentials,
  to: string,
  message: object
): Promise<GraphSendResponse> {
  try {
    const response = await graphPost<GraphSendResponse>(
      creds.graph,
      `${creds.phoneNumberId}/messages`,
      creds.token,
      { messaging_product: 'whatsapp', recipient_type: 'individual', to, ...message }
    );
    if (response.messages) return response;
  } catch (error) {
    const unknown =
      error instanceof GraphApiError
        ? isUnknownGraphAnswer(error.status, error.code)
        : !isTemporarySendError(error);
    if (!unknown) throw error;
    console.warn(`[whatsapp] send without a clear answer: ${graphErrorText(error)}`);
    if (error instanceof GraphApiError) {
      throw new WhatsAppUnconfirmedError(502, `Meta: ${graphErrorText(error)}`);
    }
  }
  throw new WhatsAppUnconfirmedError(502, UNCONFIRMED_SEND);
}

/**
 * The template may have changed at Meta since its list was saved. When it is clearly refused, by Meta
 * or by our own check, the list is read once and the message goes out once more. Never after a
 * timeout or an unknown answer: then the person may have the message already. The next people use
 * the list that was just read, so a broadcast does this at most once in 30 seconds.
 */
async function sendTemplate(
  creds: Credentials,
  input: TemplateInput,
  valuesFor: SendOptions['valuesFor']
): Promise<{ input: TemplateInput; response: GraphSendResponse }> {
  const wanted = { name: input.templateName, language: input.language };
  // With the WABA id we can check the template up front and get named parameters right.
  const { templates, old } = creds.wabaId
    ? await templatesForSend(creds, wanted)
    : { templates: [], old: false };
  const post = (list: WhatsAppTemplate[], values: TemplateInput) =>
    postMessage(creds, input.to, {
      type: 'template',
      template: templatePayload(creds, list, values),
    });
  try {
    return { input, response: await post(templates, input) };
  } catch (error) {
    const byMeta = isTemplateRefusal(error);
    if (creds.wabaId && byMeta) {
      const readBefore = new Date(Date.now() - TEMPLATES_JUST_READ_MS);
      await markWhatsAppOld(creds.wabaId, ['templates'], readBefore);
    }
    if (!old || !(byMeta || isTemplateRefused(error))) throw error;
    const newest = await readTemplates(creds).catch(() => null);
    if (!newest) throw error;
    const template = newest.find(
      ({ name, language }) => name === wanted.name && language === wanted.language
    );
    const again = template && valuesFor ? { ...input, ...valuesFor(template) } : input;
    return { input: again, response: await post(newest, again) };
  }
}

async function dispatch(
  creds: Credentials,
  scope: ClientScope,
  asked: SendWhatsAppInput,
  options?: SendOptions,
  recordType?: 'text' | 'template'
) {
  if (isWhatsAppUserId(asked.to)) {
    throw new HttpError(
      422,
      'WhatsApp hides the phone number of this person, so messages cannot be sent from here yet.'
    );
  }
  const { input, response } = await call(async () => {
    if (asked.type === 'template') return sendTemplate(creds, asked, options?.valuesFor);
    const text = { type: 'text', text: { body: asked.text, preview_url: true } };
    return { input: asked, response: await postMessage(creds, asked.to, text) };
  });
  const result = {
    messageId: response.messages[0]?.id ?? '',
    waId: response.contacts?.[0]?.wa_id ?? null,
  };

  const preview = outboundPreview(input);
  const senderLabel = outboundSenderLabel(options?.senderName);
  const stored = await recordOutbound(
    creds,
    input.to,
    preview,
    result.messageId,
    result.waId,
    senderLabel,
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

function templatePayload(creds: Credentials, templates: WhatsAppTemplate[], input: TemplateInput) {
  const template = templates.find(
    (item) => item.name === input.templateName && item.language === input.language
  );
  if (creds.wabaId && !template) {
    throw new WhatsAppTemplateError(404, 'Template not found');
  }
  if (template) {
    if (template.status !== 'APPROVED') {
      throw new WhatsAppTemplateError(
        422,
        `Template is ${template.status.toLowerCase()}, not approved`
      );
    }
    if (template.unsupportedReason) {
      throw new WhatsAppTemplateError(
        422,
        `This template can't be sent from here yet: ${template.unsupportedReason}`
      );
    }
    if (template.variables.length !== input.variables.length) {
      throw new WhatsAppTemplateError(
        400,
        `This template needs ${template.variables.length} variable(s)`
      );
    }
    if (template.headerFormat === 'DOCUMENT' && !input.headerDocumentUrl) {
      throw new WhatsAppTemplateError(400, 'This template needs a document URL for the header');
    }
    if (
      template.buttonUrlParamCount > 0 &&
      (input.buttonUrlParams?.length ?? 0) !== template.buttonUrlParamCount
    ) {
      throw new WhatsAppTemplateError(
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
            ...(input.headerDocumentFilename ? { filename: input.headerDocumentFilename } : {}),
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

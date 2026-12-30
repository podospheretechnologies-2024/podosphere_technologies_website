import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import { listableClientIds } from '@/shared/server/client-scope';
import type { AccessContext } from '@/shared/server/access';
import { HttpError } from '@/shared/server/http-error';
import {
  CALL_DAILY_LIMIT,
  CALL_PURPOSE,
  callPurpose,
  dailyLimitOf,
  type CallLanguage,
} from '../../config/whatsapp-calls';
import type { CallCheck, CallCheckLine, CallNumberItem } from '../../types/whatsapp-calls';
import type { AutoOwner } from '../inbox/inbox-auto-admin.service';
import {
  callErrorText,
  readCallSettings,
  readNumberFacts,
  setCalling,
  type CallSettings,
  type NumberFacts,
} from './whatsapp-call.graph';
import type { SaveCallSettings } from './whatsapp-call.schema';
import { numberCredentials } from './whatsapp.service';

const VIA_CRM =
  'This number is linked with RockitCRM, which has its connection to WhatsApp. Calls can’t be taken here.';

const count = (value: number) => value.toLocaleString('en-US');

async function requireNumber({ organizationId, customerId }: AutoOwner, id: string) {
  const number = await prisma.socialWhatsAppConnection.findFirst({
    where: { id, organizationId, customerId },
  });
  if (!number) throw new HttpError(404, 'Number not found');
  const crm = await prisma.socialPodoCrmWhatsAppSync.findFirst({
    where: { phoneNumberId: number.phoneNumberId },
    select: { organizationId: true },
  });
  return { number, viaCrm: Boolean(crm) };
}

async function requireOwnNumber(owner: AutoOwner, id: string) {
  const { number, viaCrm } = await requireNumber(owner, id);
  if (viaCrm) throw new HttpError(422, VIA_CRM);
  const creds = await numberCredentials(number.organizationId, number.phoneNumberId);
  if (!creds) throw new HttpError(404, 'Number not found');
  return { number, creds };
}

function limitLine(facts: NumberFacts): CallCheckLine {
  const limit = dailyLimitOf(facts.dailyLimit);
  if (limit === null) {
    return {
      state: 'unknown',
      text: `Meta did not say how many people a day this number may start chats with. Calls need ${count(CALL_DAILY_LIMIT)}.`,
    };
  }
  if (limit >= CALL_DAILY_LIMIT) {
    return {
      state: 'ok',
      text: `Daily limit: ${limit === Infinity ? 'no limit' : `${count(limit)} people`}. Calls need ${count(CALL_DAILY_LIMIT)}.`,
    };
  }
  return {
    state: 'problem',
    text: `Daily limit: ${count(limit)} people. Calls need ${count(CALL_DAILY_LIMIT)}. Verify the business in Meta Business Suite to get a higher one.`,
  };
}

function appLine({ platformType, onBusinessApp }: NumberFacts): CallCheckLine {
  if (onBusinessApp) {
    return {
      state: 'problem',
      text: 'This number is also used in the WhatsApp Business app on a phone. Meta sends its calls to the phone, not here.',
    };
  }
  if (platformType && platformType !== 'CLOUD_API') {
    return {
      state: 'problem',
      text: 'This number does not run on Meta’s servers (Cloud API) yet, so it can’t take calls here.',
    };
  }
  if (platformType === null || onBusinessApp === null) {
    return { state: 'unknown', text: 'Meta did not say how this number is connected.' };
  }
  return { state: 'ok', text: 'The number is connected in the right way for calls.' };
}

const RESTRICTED: Record<string, string> = {
  RESTRICTED_USER_INITIATED_CALLING: 'customers can’t call this number',
  RESTRICTED_BUSINESS_INITIATED_CALLING: 'the team can’t call customers',
  RESTRICTED_USER_INITIATED_CALLING_CALL_BUTTON_HIDDEN: 'the call button is hidden',
};

function restrictionLines({ restrictions }: CallSettings): CallCheckLine[] {
  return (restrictions?.restrictions_list ?? []).map(({ type, expiration }) => ({
    state: 'problem',
    text: `Meta has limited calls: ${RESTRICTED[type ?? ''] ?? 'see Meta Business Suite'}${
      expiration ? `, until ${new Date(expiration * 1000).toISOString().slice(0, 10)}` : ''
    }.`,
  }));
}

const DAYS = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'];
const clock = (time = '') => `${time.slice(0, 2)}:${time.slice(2)}`;

function hoursLine({ call_hours: hours }: CallSettings): CallCheckLine {
  const week = hours?.weekly_operating_hours ?? [];
  if (hours?.status !== 'ENABLED' || week.length === 0) {
    return { state: 'info', text: 'Call hours at Meta: customers can call at any time.' };
  }
  const days = [...week]
    .sort((a, b) => DAYS.indexOf(a.day_of_week ?? '') - DAYS.indexOf(b.day_of_week ?? ''))
    .map(({ day_of_week: day = '', open_time, close_time }) => {
      const name = day.charAt(0) + day.slice(1, 3).toLowerCase();
      return `${name} ${clock(open_time)} to ${clock(close_time)}`;
    });
  return {
    state: 'info',
    text: `Call hours at Meta: ${days.join(', ')}${hours.timezone_id ? ` (${hours.timezone_id})` : ''}. Change them in WhatsApp Manager.`,
  };
}

function switchLine(onAtMeta: boolean, enabled: boolean): CallCheckLine {
  if (onAtMeta && !enabled) {
    return {
      state: 'problem',
      text: 'Customers see a call button, but calls are switched off here, so nobody answers. Switch calls on here, or turn calling off at Meta.',
    };
  }
  if (onAtMeta) return { state: 'ok', text: 'Calling is on at Meta: customers see a call button.' };
  return {
    state: enabled ? 'problem' : 'info',
    text: `Calling is off at Meta, so customers see no call button.${enabled ? ' Turn it on below.' : ''}`,
  };
}

const eventLine = (seenAt: Date | null): CallCheckLine =>
  seenAt
    ? { state: 'ok', text: 'A call event from Meta has reached this app.' }
    : {
        state: 'unknown',
        text: 'No call event from Meta has reached this app yet. If a test call does not show up here, tick “calls” under WhatsApp > Configuration > Webhook fields in the Meta app.',
      };

export const whatsappCallSettingsService = {
  async list({ organizationId, customerId }: AutoOwner): Promise<CallNumberItem[]> {
    const numbers = await prisma.socialWhatsAppConnection.findMany({
      where: { organizationId, customerId },
      orderBy: { createdAt: 'asc' },
    });
    const linked = await prisma.socialPodoCrmWhatsAppSync.findMany({
      where: { phoneNumberId: { in: numbers.map(({ phoneNumberId }) => phoneNumberId) } },
      select: { phoneNumberId: true },
    });
    return numbers.map((number) => ({
      id: number.id,
      displayPhone: number.displayPhone,
      businessName: number.businessName,
      enabled: number.callsEnabled,
      settings: {
        outbound: number.callsOutbound,
        record: number.callsRecord,
        transcribe: number.callsTranscribe,
        summarize: number.callsSummarize,
        purpose: callPurpose(number.callsRecordPurpose, number.callsLanguage),
        language: number.callsLanguage as CallLanguage,
        keepDays: number.callsKeepDays,
      },
      viaCrm: linked.some(({ phoneNumberId }) => phoneNumberId === number.phoneNumberId),
      lastCallEventAt: number.callsWebhookAt?.toISOString() ?? null,
    }));
  },

  /** Our own switches; what is left out stays. Meta's is another one: see `switchAtMeta`. */
  async save(owner: AutoOwner, id: string, change: SaveCallSettings): Promise<void> {
    const { number, viaCrm } = await requireNumber(owner, id);
    if (change.enabled && viaCrm) throw new HttpError(422, VIA_CRM);
    await prisma.socialWhatsAppConnection.update({
      where: { id: number.id },
      data: {
        callsEnabled: change.enabled,
        callsOutbound: change.outbound,
        callsRecord: change.record,
        callsTranscribe: change.transcribe,
        callsSummarize: change.summarize,
        // Our own words are not stored, so that they follow the language.
        callsRecordPurpose:
          change.purpose && Object.values(CALL_PURPOSE).includes(change.purpose)
            ? ''
            : change.purpose,
        callsLanguage: change.language,
        callsKeepDays: change.keepDays,
      },
    });
    if (change.keepDays) {
      // Also for what is kept already, but not for the calls of a client who had the number before.
      await prisma.whatsAppCall.updateMany({
        where: { ...owner, phoneNumberId: number.phoneNumberId },
        data: { keepDays: change.keepDays },
      });
    }
  },

  /** Asks Meta about the number. Changes nothing. */
  async check(owner: AutoOwner, id: string): Promise<CallCheck> {
    const { number, creds } = await requireOwnNumber(owner, id);
    const [facts, settings] = await Promise.allSettled([
      readNumberFacts(creds),
      readCallSettings(creds),
    ]);
    const failed = (what: string, reason: unknown): CallCheckLine => ({
      state: 'unknown',
      text: `Could not read ${what}. ${callErrorText(reason)}`,
    });
    const onAtMeta = settings.status === 'fulfilled' ? settings.value.status === 'ENABLED' : null;
    const lines = [
      ...(facts.status === 'fulfilled'
        ? [appLine(facts.value), limitLine(facts.value)]
        : [failed('the number', facts.reason)]),
      ...(settings.status === 'fulfilled'
        ? [
            switchLine(onAtMeta === true, number.callsEnabled),
            ...restrictionLines(settings.value),
            hoursLine(settings.value),
          ]
        : [failed('the call settings', settings.reason)]),
      eventLine(number.callsWebhookAt),
    ];
    return {
      onAtMeta,
      ready: onAtMeta === true && number.callsEnabled && !lines.some((l) => l.state === 'problem'),
      lines,
    };
  },

  /** Meta's switch: customers see a call button from then on, or no longer. */
  async switchAtMeta(owner: AutoOwner, id: string, on: boolean): Promise<CallCheck> {
    const { number, creds } = await requireOwnNumber(owner, id);
    if (on && !number.callsEnabled) {
      throw new HttpError(422, 'Switch on “Take calls here” first, or nobody would answer.');
    }
    try {
      await setCalling(creds, on);
    } catch (error) {
      throw new HttpError(502, callErrorText(error));
    }
    return this.check(owner, id);
  },

  /** True when a call can ring on this person's screen, so that their pages ask for calls. */
  async ringsFor(ctx: AccessContext): Promise<boolean> {
    const clients = listableClientIds(ctx, 'inbox');
    const number = await prisma.socialWhatsAppConnection.findFirst({
      where: {
        organizationId: ctx.organization.id,
        callsEnabled: true,
        ...(clients === 'all' ? {} : { customerId: { in: clients } }),
      },
      select: { id: true },
    });
    return Boolean(number);
  },
};

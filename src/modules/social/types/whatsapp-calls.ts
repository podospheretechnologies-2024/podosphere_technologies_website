import type { CallLanguage } from '../config/whatsapp-calls';

/** `connecting`: someone pressed Answer, and their browser is getting ready. */
export type WhatsAppCallStatus =
  'ringing' | 'connecting' | 'answered' | 'ended' | 'missed' | 'declined' | 'failed';

/** A call in a chat. */
export interface WhatsAppCallItem {
  id: string;
  direction: 'inbound' | 'outbound';
  status: WhatsAppCallStatus;
  startedAt: string;
  durationSec: number | null;
  /** The team member who took it, or who made it. */
  person: string | null;
  /** Null when it was not asked for. */
  recording: CallFileState | null;
  transcript: CallFileState | null;
  summary: CallSummary | null;
}

/** `pending`: Meta makes it, or we still fetch it. */
export type CallFileState = 'pending' | 'stored' | 'failed' | 'deleted';

export interface CallSummary {
  summary: string;
  nextSteps: string[];
}

export interface CallTranscript {
  text: string;
  language: string | null;
}

/** Whether a person can be called now: `ask` when they have to allow it first. */
export interface CallPermissionAnswer {
  state: 'allowed' | 'ask' | 'no';
  /** For `ask`: what they get to read. For `no`: why not. */
  text: string | null;
}

/** What the browser in a call hears every few seconds. */
export interface CallBeat {
  status: WhatsAppCallStatus;
  /** For a call we make: how Meta connects it, once that is known. */
  answer: string | null;
}

/** A call that rings on this person's screen. */
export interface RingingCall {
  id: string;
  /** Name of the caller, or their number. */
  name: string;
  clientName: string | null;
  startedAt: string;
}

/** After pressing Answer: how the browser reaches the caller. */
export interface ClaimedCall {
  id: string;
  offer: string;
}

export interface CallNumberSettings {
  /** The team may call customers. Meta charges for that. */
  outbound: boolean;
  record: boolean;
  transcribe: boolean;
  /** Needs the transcript. */
  summarize: boolean;
  /** Read out to both sides before Meta records. */
  purpose: string;
  language: CallLanguage;
  keepDays: number;
}

export interface CallNumberItem {
  /** Of the connection. */
  id: string;
  displayPhone: string | null;
  businessName: string | null;
  enabled: boolean;
  settings: CallNumberSettings;
  /** Linked with PodoCRM, which has the number, so calls can't come here. */
  viaCrm: boolean;
  /** When Meta last told us of a call; null when it never did. */
  lastCallEventAt: string | null;
}

export interface CallCheckLine {
  /** `info`: nothing to do. `unknown`: Meta did not say. */
  state: 'ok' | 'problem' | 'unknown' | 'info';
  text: string;
}

export interface CallCheck {
  /** Meta's own switch: with it on, customers see a call button. Null when it could not be read. */
  onAtMeta: boolean | null;
  /** Nothing stands in the way of calls. */
  ready: boolean;
  lines: CallCheckLine[];
}

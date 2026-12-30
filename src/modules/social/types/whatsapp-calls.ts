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
  /** The team member who took it. */
  answeredBy: string | null;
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

export interface CallNumberItem {
  /** Of the connection. */
  id: string;
  displayPhone: string | null;
  businessName: string | null;
  enabled: boolean;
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

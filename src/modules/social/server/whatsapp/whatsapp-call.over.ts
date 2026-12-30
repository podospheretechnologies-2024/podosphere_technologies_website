import 'server-only';
import { callAction } from './whatsapp-call.graph';
import { numberCredentials } from './whatsapp.service';

/** Tells Meta that a call is over. It is over here already, so a failure is only logged. */
export async function tellMeta(
  call: { organizationId: string; phoneNumberId: string; metaCallId: string | null },
  action: 'reject' | 'terminate'
): Promise<void> {
  if (!call.metaCallId) return;
  try {
    const number = await numberCredentials(call.organizationId, call.phoneNumberId);
    if (number) await callAction(number, { action, call_id: call.metaCallId });
  } catch {
    // callAction logged it. Meta ends a silent line by itself after a while.
  }
}

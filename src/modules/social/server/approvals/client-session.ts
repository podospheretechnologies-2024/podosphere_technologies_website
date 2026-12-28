import 'server-only';
import { HttpError } from '@/shared/server/http-error';

/**
 * "Login as client" is for looking. What is stored in the client's name has to come from them:
 * the client reads it as their own words, and so does the team. `refusal` says what is theirs.
 */
export function assertClientSession(session: { agencyPreview?: boolean }, refusal: string): void {
  if (session.agencyPreview) {
    throw new HttpError(403, `You are viewing the portal as the client. ${refusal}`);
  }
}

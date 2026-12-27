import 'server-only';
import { HttpError } from '@/shared/server/http-error';
import { PORTAL_CONNECT_ERRORS, type PortalConnectErrorCode } from '../../config/portal-connect';

/** A failed connection in the client portal, with wording for the client. */
export class PortalConnectError extends HttpError {
  constructor(
    status: number,
    public readonly code: PortalConnectErrorCode
  ) {
    super(status, PORTAL_CONNECT_ERRORS[code]);
  }
}

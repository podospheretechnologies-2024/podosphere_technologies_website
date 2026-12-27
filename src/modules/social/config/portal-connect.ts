/** Everything a client can read after a failed connection. The page only shows these, by code. */
export const PORTAL_CONNECT_ERRORS = {
  expired: 'The connection link expired. Please try again.',
  cancelled: 'The connection was cancelled.',
  different_account: 'You signed in with a different account. Reconnect with the original account.',
  no_account:
    'No account was found for this login. For Instagram you need a Business or Creator account that is linked to a Facebook Page.',
  permissions: 'Some permissions were not allowed. Try again and allow all of them.',
  managed: 'Your agency manages this account. Ask them to add it to your portal or switch it on.',
  no_room: 'There is no room for more accounts. Ask your agency to add it.',
  not_allowed: 'Ask your agency to connect new accounts.',
  unavailable: 'This connection is not available. Ask your agency.',
  failed: 'Could not connect the account. Please try again.',
} as const;

export type PortalConnectErrorCode = keyof typeof PORTAL_CONNECT_ERRORS;

export function portalConnectErrorText(code: string | undefined): string | null {
  if (!code) return null;
  return Object.hasOwn(PORTAL_CONNECT_ERRORS, code)
    ? PORTAL_CONNECT_ERRORS[code as PortalConnectErrorCode]
    : PORTAL_CONNECT_ERRORS.failed;
}

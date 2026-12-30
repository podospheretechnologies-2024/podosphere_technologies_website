import 'server-only';

export class ProviderError extends Error {
  constructor(
    public readonly identifier: string,
    message: string,
    public readonly body?: string
  ) {
    super(message);
    this.name = new.target.name;
  }
}

// The access token expired or was revoked; a refresh (or reconnect) is needed.
export class RefreshTokenError extends ProviderError {}

// The platform rejected the request content; retrying will not help.
export class BadBodyError extends ProviderError {}

// The login worked, but it has no account this provider can connect.
export class NoAccountsError extends BadBodyError {}

// The platform is busy, rate limiting or unreachable; the same request can work later.
export class TransientProviderError extends ProviderError {}

// The platform turned the request away because there were too many.
export class RateLimitError extends TransientProviderError {}

// There was no answer at all, so nothing says that the request itself was wrong.
export class NoAnswerError extends TransientProviderError {}

// The platform may have published the item but never confirmed it. Sending it again
// could post it twice, so a person has to look first.
export class UnconfirmedPublishError extends ProviderError {
  constructor(identifier: string, name: string, body?: string) {
    super(
      identifier,
      `${name} did not confirm this post. It may already be live, so check ${name} before trying again.`,
      body
    );
  }
}

// The channel lost access permanently (app removed, account banned, ...).
export class DisconnectError extends ProviderError {}

// The user did not grant every permission the provider requires.
export class NotEnoughScopesError extends ProviderError {}

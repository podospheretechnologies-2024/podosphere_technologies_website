import 'server-only';
import { randomToken } from '@/shared/lib/crypto';
import {
  BadBodyError,
  DisconnectError,
  NoAnswerError,
  NotEnoughScopesError,
  ProviderError,
  RateLimitError,
  RefreshTokenError,
  TransientProviderError,
  UnconfirmedPublishError,
} from './provider.errors';
import type {
  AuthenticateParams,
  AuthTokenDetails,
  GeneratedAuthUrl,
  PublishItem,
  PublishResult,
  PublishTarget,
  PublishThread,
  SocialProvider,
} from './social-provider.interface';

const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 5000;

// 'rate-limit' means the request was turned away; 'retry' means the platform had an
// internal error and may have handled the request anyway.
export type ProviderErrorKind =
  'rate-limit' | 'retry' | 'refresh-token' | 'bad-body' | 'disconnect';

export interface ProviderErrorClassification {
  kind: ProviderErrorKind;
  message: string;
}

export interface ProviderFetchOptions extends RequestInit {
  /** Short label used in error messages, e.g. "exchange token". */
  action?: string;
  /**
   * Set on the request that makes the post visible. Such a request is never sent
   * again unless the platform clearly turned it away, so nothing is posted twice.
   */
  commit?: boolean;
}

// The request never left this machine, so the platform cannot have acted on it.
const NOT_SENT_CODES = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'UND_ERR_CONNECT_TIMEOUT',
]);

function wasNeverSent(error: unknown): boolean {
  const cause =
    error instanceof Error ? (error.cause as { code?: unknown } | undefined) : undefined;
  return typeof cause?.code === 'string' && NOT_SENT_CODES.has(cause.code);
}

export function kindForStatus(status: number): ProviderErrorKind {
  if (status === 429) return 'rate-limit';
  if (status >= 500) return 'retry';
  if (status === 401) return 'refresh-token';
  return 'bad-body';
}

async function bufferResponse(response: Response): Promise<Response> {
  const body = await response.arrayBuffer();
  return new Response(body.byteLength > 0 ? body : null, {
    status: response.status,
    headers: response.headers,
  });
}

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

export abstract class SocialProviderBase implements SocialProvider {
  abstract readonly identifier: string;
  abstract readonly name: string;
  abstract readonly scopes: readonly string[];
  abstract readonly requiredEnv: readonly string[];
  readonly isBetweenSteps: boolean = false;
  readonly refreshWait: boolean = false;

  abstract maxLength(): number;
  abstract generateAuthUrl(redirectUri: string): Promise<GeneratedAuthUrl>;
  abstract authenticate(params: AuthenticateParams): Promise<AuthTokenDetails | AuthTokenDetails[]>;
  abstract refreshToken(refreshToken: string): Promise<AuthTokenDetails>;
  abstract post(target: PublishTarget, item: PublishItem): Promise<PublishResult>;
  abstract comment(
    target: PublishTarget,
    thread: PublishThread,
    item: PublishItem
  ): Promise<PublishResult>;

  isConfigured(): boolean {
    return this.requiredEnv.every((name) => Boolean(process.env[name]));
  }

  protected getEnv(name: string): string {
    const value = process.env[name];
    if (!value) {
      throw new ProviderError(this.identifier, `${this.name} is not configured (missing ${name})`);
    }
    return value;
  }

  protected createState(): string {
    return randomToken(24);
  }

  protected wait(ms: number): Promise<void> {
    return sleep(ms);
  }

  // Lets a provider recognise platform specific error payloads. Returning
  // undefined falls back to status code based handling.
  protected classifyError?(body: string, status: number): ProviderErrorClassification | undefined;

  protected checkScopes(granted: string | readonly string[] | undefined) {
    const grantedScopes = Array.isArray(granted)
      ? granted
      : String(granted ?? '')
          .split(/[\s,]+/)
          .filter(Boolean);
    const missing = this.scopes.filter((scope) => !grantedScopes.includes(scope));
    if (missing.length > 0) {
      throw new NotEnoughScopesError(
        this.identifier,
        `Missing permissions: ${missing.join(', ')}. Please reconnect and approve every permission.`
      );
    }
  }

  // fetch wrapper with retries for rate limits / server errors and typed errors
  // for everything else, so callers can react (refresh token, disconnect, ...).
  protected async fetch(
    url: string,
    { action = 'request', commit = false, ...init }: ProviderFetchOptions = {},
    attempt = 1
  ): Promise<Response> {
    let response: Response;
    let body: string;
    try {
      response = await fetch(url, init);
      if (response.ok) {
        // For a commit the answer is read here: losing it halfway is as uncertain as no answer.
        return commit ? await bufferResponse(response) : response;
      }
      body = await response.text().catch(() => '');
    } catch (error) {
      const detail = error instanceof Error ? `${error.message} ${String(error.cause ?? '')}` : '';
      if (commit && !wasNeverSent(error)) {
        throw new UnconfirmedPublishError(this.identifier, this.name, detail);
      }
      throw new NoAnswerError(this.identifier, `${this.name} could not be reached`, detail);
    }

    const classified = this.classifyError?.(body, response.status);
    const kind = classified?.kind ?? kindForStatus(response.status);
    const isTemporary = kind === 'rate-limit' || (kind === 'retry' && !commit);

    if (isTemporary && attempt < MAX_ATTEMPTS) {
      await sleep(RETRY_DELAY_MS);
      return this.fetch(url, { action, commit, ...init }, attempt + 1);
    }

    const message = classified?.message ?? `${this.name} ${action} failed (${response.status})`;

    if (kind === 'rate-limit') {
      throw new RateLimitError(this.identifier, message, body);
    }
    if (isTemporary) {
      throw new TransientProviderError(this.identifier, message, body);
    }
    switch (kind) {
      case 'retry':
        throw new UnconfirmedPublishError(this.identifier, this.name, body);
      case 'disconnect':
        throw new DisconnectError(this.identifier, message, body);
      case 'refresh-token':
        throw new RefreshTokenError(this.identifier, message, body);
      default:
        throw new BadBodyError(this.identifier, message, body);
    }
  }
}

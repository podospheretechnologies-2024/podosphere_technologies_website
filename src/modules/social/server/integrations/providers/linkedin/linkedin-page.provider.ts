import 'server-only';
import { BadBodyError } from '../../core/provider.errors';
import { SocialProviderBase } from '../../core/social-provider.base';
import type {
  AuthTokenDetails,
  GeneratedAuthUrl,
  PublishResult,
} from '../../core/social-provider.interface';

/**
 * LinkedIn company page. It needs LinkedIn's Community Management product, which LinkedIn only gives
 * to an app that has no other product, so it runs on an OAuth app of its own, next to the one of
 * the personal profile (LINKEDIN_CLIENT_ID).
 *
 * Stub: it can be listed, but not connected yet.
 */
export class LinkedInPageProvider extends SocialProviderBase {
  readonly identifier = 'linkedin-page';
  readonly name = 'LinkedIn Page';
  readonly scopes: readonly string[] = [];
  readonly requiredEnv = ['LINKEDIN_PAGE_CLIENT_ID', 'LINKEDIN_PAGE_CLIENT_SECRET'] as const;
  override readonly refreshWait = true;

  maxLength() {
    return 3000;
  }

  async generateAuthUrl(): Promise<GeneratedAuthUrl> {
    throw this.notReady();
  }

  /** One entry per page: with more than one, the person picks in the page picker. */
  async authenticate(): Promise<AuthTokenDetails[]> {
    throw this.notReady();
  }

  async refreshToken(): Promise<AuthTokenDetails> {
    throw this.notReady();
  }

  async post(): Promise<PublishResult> {
    throw this.notReady();
  }

  async comment(): Promise<PublishResult> {
    throw this.notReady();
  }

  private notReady(): BadBodyError {
    return new BadBodyError(this.identifier, 'LinkedIn company pages cannot be connected yet');
  }
}

import 'server-only';
import type {
  AuthenticateParams,
  AuthTokenDetails,
  PublishTarget,
} from '../../core/social-provider.interface';
import { LinkedInProviderBase, type LinkedInToken } from './linkedin.provider.base';

const USERINFO_URL = 'https://api.linkedin.com/v2/userinfo';

interface LinkedInUserInfo {
  sub: string;
  name: string;
  picture?: string;
}

// Personal LinkedIn profile. Uses the self-serve "Sign In with LinkedIn using
// OpenID Connect" and "Share on LinkedIn" products.
export class LinkedInProvider extends LinkedInProviderBase {
  readonly identifier = 'linkedin';
  readonly name = 'LinkedIn';
  readonly scopes = ['openid', 'profile', 'w_member_social'] as const;
  readonly requiredEnv = ['LINKEDIN_CLIENT_ID', 'LINKEDIN_CLIENT_SECRET'] as const;
  protected readonly canReadImages = false;

  async authenticate(params: AuthenticateParams): Promise<AuthTokenDetails> {
    return this.toAuthDetails(await this.exchangeCode(params));
  }

  async refreshToken(refreshToken: string): Promise<AuthTokenDetails> {
    return this.toAuthDetails(await this.renewToken(refreshToken));
  }

  protected author(target: PublishTarget): string {
    return `urn:li:person:${target.internalId}`;
  }

  private async toAuthDetails(token: LinkedInToken): Promise<AuthTokenDetails> {
    const response = await this.fetch(USERINFO_URL, {
      action: 'load profile',
      headers: { Authorization: `Bearer ${token.access_token}` },
    });
    const profile = (await response.json()) as LinkedInUserInfo;

    return {
      internalId: profile.sub,
      name: profile.name,
      picture: profile.picture,
      accessToken: token.access_token,
      refreshToken: token.refresh_token,
      expiresIn: token.expires_in,
    };
  }
}

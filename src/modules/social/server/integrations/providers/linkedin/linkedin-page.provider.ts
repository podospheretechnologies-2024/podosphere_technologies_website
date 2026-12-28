import 'server-only';
import { NoAccountsError, ProviderError } from '../../core/provider.errors';
import type {
  AuthenticateParams,
  AuthTokenDetails,
  PublishTarget,
} from '../../core/social-provider.interface';
import { LinkedInProviderBase } from './linkedin.provider.base';

const PAGE_SIZE = 100;
const BATCH_SIZE = 50;
const ORGANIZATION_URN = /^urn:li:organization:(\d+)$/;

/** Roles that LinkedIn lets post for a page. Its guides use both names of the content admin. */
const POSTING_ROLES = new Set([
  'ADMINISTRATOR',
  'CONTENT_ADMINISTRATOR',
  'CONTENT_ADMIN',
  'DIRECT_SPONSORED_CONTENT_POSTER',
]);

interface OrganizationAcl {
  role?: string;
  state?: string;
  organization?: string;
  organizationTarget?: string;
}

interface Organization {
  localizedName?: string;
  vanityName?: string;
  logoV2?: { cropped?: string; original?: string };
}

type Batch<T> = { results?: Record<string, T> };

function chunks<T>(items: readonly T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += BATCH_SIZE) out.push(items.slice(i, i + BATCH_SIZE));
  return out;
}

/** A logo comes as an old kind of id, which the images API only knows under its own name. */
function logoUrn({ logoV2 }: Organization): string | undefined {
  const urn = logoV2?.cropped ?? logoV2?.original;
  return urn?.startsWith('urn:li:') ? urn.replace(/^urn:li:[^:]+:/, 'urn:li:image:') : undefined;
}

/**
 * LinkedIn company page. It needs LinkedIn's Community Management product, which LinkedIn only gives
 * to an app that has no other product, so it runs on an OAuth app of its own, next to the one of
 * the personal profile (LINKEDIN_CLIENT_ID).
 */
export class LinkedInPageProvider extends LinkedInProviderBase {
  readonly identifier = 'linkedin-page';
  readonly name = 'LinkedIn Page';
  readonly scopes = [
    'w_organization_social',
    'r_organization_social',
    'rw_organization_admin',
  ] as const;
  readonly requiredEnv = ['LINKEDIN_PAGE_CLIENT_ID', 'LINKEDIN_PAGE_CLIENT_SECRET'] as const;
  protected readonly canReadImages = true;

  /** One entry per page: with more than one, the person picks in the page picker. */
  async authenticate(params: AuthenticateParams): Promise<AuthTokenDetails[]> {
    const token = await this.exchangeCode(params);
    const ids = await this.findPages(token.access_token);
    if (ids.length === 0) {
      throw new NoAccountsError(
        this.identifier,
        'This LinkedIn login cannot post for any company page. Ask an admin of the page to make you an admin or content admin.'
      );
    }

    const pages = await this.loadPages(token.access_token, ids);
    const logos = await this.loadLogos(token.access_token, [...pages.values()]);
    return ids.map((id) => {
      const page = pages.get(id) ?? {};
      return {
        internalId: id,
        name: page.localizedName ?? `LinkedIn Page ${id}`,
        username: page.vanityName,
        picture: logos.get(logoUrn(page) ?? ''),
        accessToken: token.access_token,
        refreshToken: token.refresh_token,
        expiresIn: token.expires_in,
        grantedScopes: token.scope?.split(/[\s,]+/).filter(Boolean),
      };
    });
  }

  /** Only the tokens are used: every page of the login shares them. */
  async refreshToken(refreshToken: string): Promise<AuthTokenDetails> {
    const token = await this.renewToken(refreshToken);
    return {
      internalId: this.identifier,
      name: this.name,
      accessToken: token.access_token,
      refreshToken: token.refresh_token,
      expiresIn: token.expires_in,
    };
  }

  protected author(target: PublishTarget): string {
    return `urn:li:organization:${target.internalId}`;
  }

  /** Ids of the pages this person may post for; one page can be listed once per role. */
  private async findPages(accessToken: string): Promise<string[]> {
    const ids = new Set<string>();
    for (let start = 0; ; start += PAGE_SIZE) {
      const { elements = [] } = await this.read<{ elements?: OrganizationAcl[] }>(
        accessToken,
        `organizationAcls?q=roleAssignee&state=APPROVED&count=${PAGE_SIZE}&start=${start}`,
        'load pages'
      );
      for (const { role = '', state, organization, organizationTarget } of elements) {
        const id = ORGANIZATION_URN.exec(organization ?? organizationTarget ?? '')?.[1];
        if (id && state === 'APPROVED' && POSTING_ROLES.has(role)) ids.add(id);
      }
      if (elements.length < PAGE_SIZE) return [...ids];
    }
  }

  /** `organizations` only answers for pages the person administers, the lookup for all others. */
  private async loadPages(
    accessToken: string,
    ids: readonly string[]
  ): Promise<Map<string, Organization>> {
    const pages = new Map<string, Organization>();
    for (const resource of ['organizations', 'organizationsLookup']) {
      for (const batch of chunks(ids.filter((id) => !pages.has(id)))) {
        const results = await this.readBatch<Organization>(
          accessToken,
          `${resource}?ids=List(${batch.join(',')})`,
          'load page names'
        );
        for (const [id, page] of Object.entries(results)) pages.set(id, page);
      }
    }
    return pages;
  }

  private async loadLogos(
    accessToken: string,
    pages: readonly Organization[]
  ): Promise<Map<string, string>> {
    const logos = new Map<string, string>();
    for (const batch of chunks(pages.flatMap((page) => logoUrn(page) ?? []))) {
      const results = await this.readBatch<{ downloadUrl?: string }>(
        accessToken,
        `images?ids=List(${batch.map(encodeURIComponent).join(',')})`,
        'load page logos'
      );
      for (const [urn, { downloadUrl }] of Object.entries(results)) {
        if (downloadUrl) logos.set(urn, downloadUrl);
      }
    }
    return logos;
  }

  /** Names and logos are only decoration: without them the page can still be connected. */
  private async readBatch<T>(
    accessToken: string,
    path: string,
    action: string
  ): Promise<Record<string, T>> {
    try {
      return (await this.read<Batch<T>>(accessToken, path, action)).results ?? {};
    } catch (error) {
      if (!(error instanceof ProviderError)) throw error;
      console.warn(`[linkedin] ${action}: ${error.message}`);
      return {};
    }
  }
}

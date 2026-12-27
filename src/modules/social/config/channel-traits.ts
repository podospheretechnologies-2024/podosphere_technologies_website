/**
 * What the app has to know about a channel's provider outside the provider class itself. Safe to
 * import in the browser. A new kind of channel is added here, not in lists inside components.
 */

/** Providers that are a second kind of another platform: same look, limits and rules. */
const BASE_PROVIDERS: Record<string, string> = {
  'linkedin-page': 'linkedin',
};

/** `linkedin` for `linkedin-page`; every other provider is its own base. */
export function baseProvider(identifier: string): string {
  return Object.hasOwn(BASE_PROVIDERS, identifier) ? BASE_PROVIDERS[identifier] : identifier;
}

type HasProvider = { providerIdentifier: string };

/** A profile and a page of the same platform. */
export function isOtherKind(a: HasProvider, b: HasProvider): boolean {
  return (
    a.providerIdentifier !== b.providerIdentifier &&
    baseProvider(a.providerIdentifier) === baseProvider(b.providerIdentifier)
  );
}

/** Platforms (base providers) whose `comment()` posts a follow-up under the main post. */
const FIRST_COMMENT_PLATFORMS = new Set(['facebook', 'instagram', 'linkedin']);

export function supportsFirstComment(identifier: string): boolean {
  return FIRST_COMMENT_PLATFORMS.has(baseProvider(identifier));
}

/** One login can bring several accounts: the person ticks the ones to connect. */
export const ACCOUNT_PICKER_PROVIDERS = ['facebook', 'instagram', 'linkedin-page'] as const;

export function hasAccountPicker(identifier: string): boolean {
  return (ACCOUNT_PICKER_PROVIDERS as readonly string[]).includes(identifier);
}

/** Instagram and Facebook, the channels that Meta gives reach and impressions for. */
export function isMetaChannel({ providerIdentifier }: HasProvider): boolean {
  return providerIdentifier === 'facebook' || providerIdentifier === 'instagram';
}

/**
 * Whether the analytics worker saves daily numbers for a provider. Insights only lists these, so a
 * channel never shows as "no numbers yet" while nothing collects them.
 */
const SAVES_DAILY_NUMBERS: Record<string, boolean> = {
  facebook: true,
  instagram: true,
  youtube: true,
  'linkedin-page': true,
};

export const DAILY_NUMBER_PROVIDERS: readonly string[] = Object.keys(SAVES_DAILY_NUMBERS).filter(
  (identifier) => SAVES_DAILY_NUMBERS[identifier]
);

/**
 * For choices made without a person: a company page goes before the personal profile of the same
 * platform, so one post never goes to both.
 */
export function preferPages<T extends HasProvider>(channels: readonly T[]): T[] {
  const withPage = new Set(
    channels
      .map(({ providerIdentifier }) => providerIdentifier)
      .filter((identifier) => baseProvider(identifier) !== identifier)
      .map(baseProvider)
  );
  return channels.filter(({ providerIdentifier }) => !withPage.has(providerIdentifier));
}

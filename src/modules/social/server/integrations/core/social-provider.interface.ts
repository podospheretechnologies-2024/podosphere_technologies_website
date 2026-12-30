import 'server-only';
import type { ChannelOptions } from '../../../config/channel-options';

export interface GeneratedAuthUrl {
  url: string;
  state: string;
  codeVerifier: string;
}

export interface AuthenticateParams {
  code: string;
  codeVerifier: string;
  redirectUri: string;
  /** Meta only: persist only these Page / IG ids. Omit to list every account for a picker. */
  pageIds?: string[];
}

export interface AuthTokenDetails {
  internalId: string;
  name: string;
  username?: string;
  picture?: string;
  accessToken: string;
  refreshToken?: string;
  /** Seconds until the access token expires. */
  expiresIn?: number;
  /** Merged into the channel's `additionalSettings`; see `validSettings`. */
  metadata?: Record<string, unknown>;
  /**
   * Values of `metadata` keys that the account has now, e.g. all its Pinterest boards. On a
   * reconnect a stored value that is still one of them stays, so posts keep going to the same place.
   */
  validSettings?: Record<string, readonly unknown[]>;
  /** What the person allowed, stored as `additionalSettings.grantedScopes`. */
  grantedScopes?: readonly string[];
}

export interface PublishMedia {
  /** In the media library; channel options name a file by it. */
  id?: string;
  type: 'image' | 'video';
  /** Where the file was meant to go, e.g. an Instagram story or reel. */
  format: 'post' | 'reel' | 'story';
  mimeType: string;
  alt: string | null;
  /** The alt text was settled with this post, see `PostMedia.ownAlt`. */
  ownAlt?: boolean;
  /** Absolute URL of the file, for platforms that download media themselves. */
  url: string;
  /** Loads the file lazily so nothing is read for items that fail validation. */
  read(): Promise<Buffer>;
  /** The same file, read piece by piece while it is sent. Left out where the storage cannot. */
  open?(): Promise<Blob>;
}

export interface PublishItem {
  content: string;
  /**
   * Only set when links in `content` were swapped for tracked ones: the text as somebody wrote it.
   * A title that is made from the text comes from here.
   */
  writtenContent?: string;
  media: PublishMedia[];
  /**
   * Channel options, only set on the first item of a thread and only when somebody filled any in.
   * Without them the post must go out exactly as it did before options existed.
   */
  options?: ChannelOptions;
  /** The picture behind `options.youtube.thumbnailMediaId`, already checked. */
  thumbnail?: PublishMedia;
}

/** The connected account a post is published as. */
export interface PublishTarget {
  internalId: string;
  accessToken: string;
  /** Provider-specific settings from the integration row (e.g. Pinterest boardId). */
  settings?: Record<string, unknown>;
  /** The queue does not try again after this one. */
  isLastAttempt?: boolean;
}

export interface PublishThread {
  /** Release id of the first post of the thread. */
  rootReleaseId: string;
  /** Release id of the item this comment follows. */
  parentReleaseId: string;
}

/** A channel that is being removed. */
export interface DisconnectTarget extends PublishTarget {
  refreshToken: string | null;
}

export interface PublishResult {
  releaseId: string;
  releaseUrl: string;
  /** The post is live, but a part of it did not work. Shown to the team; the post stays published. */
  warning?: string;
}

// Every channel (LinkedIn, X, Facebook, ...) implements this contract so the
// integration and publishing services can stay platform agnostic.
export interface SocialProvider {
  readonly identifier: string;
  readonly name: string;
  readonly scopes: readonly string[];
  /** Needs an extra step after OAuth (e.g. picking a page) before it can post. */
  readonly isBetweenSteps: boolean;
  /** Refresh the token shortly before it expires instead of on failure. */
  readonly refreshWait: boolean;
  /** Environment variables that must be set for the provider to be usable. */
  readonly requiredEnv: readonly string[];

  isConfigured(): boolean;
  maxLength(): number;
  generateAuthUrl(redirectUri: string): Promise<GeneratedAuthUrl>;
  /**
   * Returns one entry per account the login grants access to. Most platforms grant a single
   * account; Facebook grants every Page the user picked in the login dialog.
   */
  authenticate(params: AuthenticateParams): Promise<AuthTokenDetails | AuthTokenDetails[]>;
  refreshToken(refreshToken: string): Promise<AuthTokenDetails>;
  /** Publishes the first item of a thread. */
  post(target: PublishTarget, item: PublishItem): Promise<PublishResult>;
  /**
   * What can only be done once the post is live, e.g. setting a thumbnail. Called after `post`, when
   * the post is already saved as published, and never twice. Returns a warning for the team when it
   * did not work.
   */
  afterPublished?(
    target: PublishTarget,
    item: PublishItem,
    result: PublishResult
  ): Promise<string | null>;
  /** Publishes a follow-up item (comment / reply) of an already published thread. */
  comment(target: PublishTarget, thread: PublishThread, item: PublishItem): Promise<PublishResult>;
  /**
   * Called once before a channel is removed, e.g. to revoke its token. Best effort: an error or a
   * slow answer never stops the removal. One login can be behind several channels, so do not revoke
   * what the others still need.
   */
  onDisconnect?(target: DisconnectTarget): Promise<void>;
}

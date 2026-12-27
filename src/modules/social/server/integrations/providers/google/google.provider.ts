import 'server-only';
import {
  BadBodyError,
  RefreshTokenError,
  TransientProviderError,
  UnconfirmedPublishError,
} from '../../core/provider.errors';
import {
  kindForStatus,
  SocialProviderBase,
  type ProviderErrorClassification,
} from '../../core/social-provider.base';
import type {
  AuthenticateParams,
  AuthTokenDetails,
  GeneratedAuthUrl,
  PublishItem,
  PublishMedia,
  PublishResult,
  PublishTarget,
} from '../../core/social-provider.interface';
import { YOUTUBE_DESCRIPTION_MAX_LENGTH } from '../../../../config/channel-options';
import { isYouTubeThumbnailType } from '../../../../config/publish-rules/youtube';
import { classifyYouTubeError, readYouTubeError, youtubeErrorMessage } from './youtube-errors';
import {
  descriptionProblem,
  readUploadState,
  youtubeVideo,
  type UploadedVideo,
  type UploadState,
} from './youtube-video';

const AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const UPLOAD_ATTEMPTS = 3;
const UPLOAD_CHECK_DELAY_MS = 5000;

interface GoogleTokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  /** What the person allowed, separated by spaces; they can leave boxes empty. */
  scope?: string;
  error?: string;
  error_description?: string;
}

async function exchangeCode(clientId: string, clientSecret: string, params: AuthenticateParams) {
  const body = new URLSearchParams({
    code: params.code,
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: params.redirectUri,
    grant_type: 'authorization_code',
  });
  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const payload = (await response.json().catch(() => ({}))) as GoogleTokenResponse;
  if (!response.ok || !payload.access_token) {
    throw new RefreshTokenError('google', payload.error_description || 'Google token exchange failed');
  }
  return payload;
}

async function refreshGoogleToken(clientId: string, clientSecret: string, refreshToken: string) {
  const body = new URLSearchParams({
    refresh_token: refreshToken,
    client_id: clientId,
    client_secret: clientSecret,
    grant_type: 'refresh_token',
  });
  let response: Response;
  try {
    response = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
  } catch (error) {
    throw new TransientProviderError('google', 'Google could not be reached', String(error));
  }
  const payload = (await response.json().catch(() => ({}))) as GoogleTokenResponse;
  if (response.ok && payload.access_token) {
    return payload;
  }

  const message = payload.error_description || 'Google token refresh failed';
  // Only a refused grant needs a reconnect. An outage, a rate limit or a wrong client
  // secret on our side must not switch the channel off.
  const isRefused =
    (response.status === 400 || response.status === 401) && payload.error !== 'invalid_client';
  throw isRefused
    ? new RefreshTokenError('google', message)
    : new TransientProviderError('google', message);
}

// Google API errors look like { error: { message } }; the status says what to do.
function classifyGoogleError(
  name: string,
  body: string,
  status: number
): ProviderErrorClassification | undefined {
  try {
    const message = (JSON.parse(body) as { error?: { message?: string } }).error?.message;
    return message ? { kind: kindForStatus(status), message: `${name}: ${message}` } : undefined;
  } catch {
    return undefined;
  }
}

interface YouTubeChannelList {
  items?: {
    id: string;
    snippet?: { title?: string; customUrl?: string; thumbnails?: { default?: { url?: string } } };
  }[];
}

// We only ask for YouTube scopes, so the Google userinfo endpoint is not
// available: the channel itself is the identity of the connection.
async function myYouTubeChannel(accessToken: string) {
  const response = await fetch('https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true', {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new BadBodyError(
      'youtube',
      youtubeErrorMessage(readYouTubeError(body)) ?? 'YouTube: could not read the channel',
      body
    );
  }
  const listed = (await response.json().catch(() => ({}))) as YouTubeChannelList;
  const channel = listed.items?.[0];
  if (!channel) {
    throw new BadBodyError(
      'youtube',
      'This Google account has no YouTube channel. Connect again and pick the account (or brand account) that owns the channel.'
    );
  }
  return channel;
}

/** Read from disk while it is sent where the storage can do that, so a big video is not in memory. */
async function openFile(media: PublishMedia): Promise<Blob> {
  if (media.open) return media.open();
  const buffer = await media.read();
  return new Blob([new Uint8Array(buffer)], { type: media.mimeType });
}

/** YouTube can decide on its own to keep a video private, e.g. for an app it has not checked yet. */
function privacyWarning(wanted: string, got: string | undefined): string | null {
  return got && got !== wanted
    ? `The post asked for a ${wanted} video, but YouTube made it ${got}. Check it in YouTube Studio.`
    : null;
}

/**
 * There is no `onDisconnect` that revokes the token, on purpose. Google takes back everything this
 * person ever allowed this Google app, not one token, and the same app (GOOGLE_CLIENT_ID) is behind
 * other YouTube channels, Google Business, Analytics, Sheets and Google Ads. Which of those belong to
 * the same person cannot be known: the YouTube scopes do not say whose login it is, and a channel is
 * stored under its own id. So removing a channel only deletes our copy of the token, with the
 * channel; the person can take the access back at https://myaccount.google.com/permissions.
 */
export class YouTubeProvider extends SocialProviderBase {
  readonly identifier = 'youtube';
  readonly name = 'YouTube';
  readonly scopes = ['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube.readonly'] as const;
  readonly requiredEnv = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'] as const;
  override readonly refreshWait = true;

  maxLength() {
    return YOUTUBE_DESCRIPTION_MAX_LENGTH;
  }

  async generateAuthUrl(redirectUri: string): Promise<GeneratedAuthUrl> {
    const state = this.createState();
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: this.getEnv('GOOGLE_CLIENT_ID'),
      redirect_uri: redirectUri,
      state,
      scope: this.scopes.join(' '),
      access_type: 'offline',
      // select_account lets the user pick the brand account that owns the channel.
      prompt: 'select_account consent',
    });
    return { url: `${AUTHORIZE_URL}?${params}`, state, codeVerifier: '' };
  }

  async authenticate(params: AuthenticateParams): Promise<AuthTokenDetails> {
    const token = await exchangeCode(this.getEnv('GOOGLE_CLIENT_ID'), this.getEnv('GOOGLE_CLIENT_SECRET'), params);
    const channel = await myYouTubeChannel(token.access_token!);
    return {
      internalId: channel.id,
      name: channel.snippet?.title || 'YouTube channel',
      username: channel.snippet?.customUrl,
      picture: channel.snippet?.thumbnails?.default?.url,
      accessToken: token.access_token!,
      refreshToken: token.refresh_token,
      expiresIn: token.expires_in,
      grantedScopes: token.scope?.split(' ').filter(Boolean),
    };
  }

  // Only the tokens are stored on refresh; the channel id/name stay as connected.
  async refreshToken(refreshToken: string): Promise<AuthTokenDetails> {
    const token = await refreshGoogleToken(
      this.getEnv('GOOGLE_CLIENT_ID'),
      this.getEnv('GOOGLE_CLIENT_SECRET'),
      refreshToken
    );
    return {
      internalId: this.identifier,
      name: this.name,
      accessToken: token.access_token!,
      refreshToken,
      expiresIn: token.expires_in,
    };
  }

  async post(target: PublishTarget, item: PublishItem): Promise<PublishResult> {
    const video = item.media.find((media) => media.type === 'video');
    if (!video) {
      throw new BadBodyError(this.identifier, 'YouTube posts need a video file');
    }
    const problem = descriptionProblem(item.content);
    if (problem) throw new BadBodyError(this.identifier, problem);

    const file = await openFile(video);
    const metadata = youtubeVideo(item.content, item.options?.youtube);
    const init = await this.fetch(
      'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',
      {
        action: 'start upload',
        method: 'POST',
        headers: {
          Authorization: `Bearer ${target.accessToken}`,
          'Content-Type': 'application/json',
          'X-Upload-Content-Type': video.mimeType,
          'X-Upload-Content-Length': String(file.size),
        },
        body: JSON.stringify(metadata),
      }
    );
    const uploadUrl = init.headers.get('location');
    if (!uploadUrl) {
      throw new BadBodyError(this.identifier, 'YouTube upload could not start');
    }
    const uploaded = await this.sendVideo(uploadUrl, file, video.mimeType);
    if (!uploaded.id) {
      throw new BadBodyError(this.identifier, 'YouTube did not return the id of the new video');
    }

    // From here on the video is on YouTube, so nothing may fail the post any more.
    const warnings = [
      privacyWarning(metadata.status.privacyStatus, uploaded.status?.privacyStatus),
      item.thumbnail && (await this.setThumbnail(target, uploaded.id, item.thumbnail)),
    ].filter((warning): warning is string => Boolean(warning));
    return {
      releaseId: uploaded.id,
      releaseUrl: `https://www.youtube.com/watch?v=${uploaded.id}`,
      ...(warnings.length > 0 ? { warning: warnings.join(' ') } : {}),
    };
  }

  /**
   * The video goes live as soon as the last byte arrives, so an upload without an answer is never
   * started again. YouTube is asked what it has, and only the rest is sent, to the same address.
   */
  private async sendVideo(uploadUrl: string, file: Blob, type: string): Promise<UploadedVideo> {
    let start = 0;
    for (let attempt = 1; ; attempt++) {
      try {
        const response = await this.fetch(uploadUrl, {
          action: 'upload video',
          commit: true,
          method: 'PUT',
          headers: {
            'Content-Type': type,
            ...(start > 0
              ? { 'Content-Range': `bytes ${start}-${file.size - 1}/${file.size}` }
              : {}),
          },
          body: start > 0 ? file.slice(start) : file,
        });
        return (await response.json().catch(() => ({}))) as UploadedVideo;
      } catch (error) {
        if (!(error instanceof UnconfirmedPublishError)) throw error;
        const state = await this.askUploadState(uploadUrl, file.size);
        if (state.kind === 'done') return state.video;
        if (state.kind === 'unknown' || attempt >= UPLOAD_ATTEMPTS) throw error;
        start = state.received;
      }
    }
  }

  /** Asks more than once: YouTube may be away for a moment, or still busy making the video. */
  private async askUploadState(uploadUrl: string, size: number): Promise<UploadState> {
    let state: UploadState = { kind: 'unknown' };
    for (let attempt = 1; attempt <= UPLOAD_ATTEMPTS && state.kind === 'unknown'; attempt++) {
      await this.wait(UPLOAD_CHECK_DELAY_MS);
      state = await readUploadState(uploadUrl, size);
    }
    return state;
  }

  /** Never throws: the video is there with or without it. Returns what to tell people, if anything. */
  private async setThumbnail(
    target: PublishTarget,
    videoId: string,
    thumbnail: PublishMedia
  ): Promise<string | null> {
    let reason: string;
    try {
      if (!isYouTubeThumbnailType(thumbnail.mimeType)) {
        throw new BadBodyError(this.identifier, 'It must be a JPG or PNG picture.');
      }
      await this.fetch(
        `https://www.googleapis.com/upload/youtube/v3/thumbnails/set?uploadType=media&videoId=${encodeURIComponent(videoId)}`,
        {
          action: 'set thumbnail',
          method: 'POST',
          headers: {
            Authorization: `Bearer ${target.accessToken}`,
            'Content-Type': thumbnail.mimeType,
          },
          body: await openFile(thumbnail),
        }
      );
      return null;
    } catch (error) {
      const refused =
        error instanceof BadBodyError && readYouTubeError(error.body ?? '').reason === 'forbidden';
      if (refused) reason = 'Verify the channel at youtube.com/verify first.';
      else reason = error instanceof Error ? error.message : String(error);
    }
    console.warn(`[youtube] thumbnail of ${videoId} was not set: ${reason}`);
    return `The video is on YouTube, but without its thumbnail. ${reason}`;
  }

  async comment(): Promise<PublishResult> {
    throw new BadBodyError(this.identifier, 'YouTube comments are not published from Podo Social');
  }

  protected override classifyError(body: string, status: number) {
    return classifyYouTubeError(body, status);
  }
}

export class GoogleBusinessProvider extends SocialProviderBase {
  readonly identifier = 'google-business';
  readonly name = 'Google Business Profile';
  readonly scopes = ['https://www.googleapis.com/auth/business.manage'] as const;
  readonly requiredEnv = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'] as const;
  override readonly refreshWait = true;

  maxLength() {
    return 1500;
  }

  async generateAuthUrl(redirectUri: string): Promise<GeneratedAuthUrl> {
    const state = this.createState();
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: this.getEnv('GOOGLE_CLIENT_ID'),
      redirect_uri: redirectUri,
      state,
      scope: this.scopes.join(' '),
      access_type: 'offline',
      prompt: 'consent',
    });
    return { url: `${AUTHORIZE_URL}?${params}`, state, codeVerifier: '' };
  }

  async authenticate(params: AuthenticateParams): Promise<AuthTokenDetails> {
    const token = await exchangeCode(this.getEnv('GOOGLE_CLIENT_ID'), this.getEnv('GOOGLE_CLIENT_SECRET'), params);
    const accounts = await fetch('https://mybusinessaccountmanagement.googleapis.com/v1/accounts', {
      headers: { Authorization: `Bearer ${token.access_token}` },
    });
    const listed = (await accounts.json().catch(() => ({}))) as {
      accounts?: { name: string; accountName?: string }[];
      error?: { message?: string };
    };
    if (!accounts.ok) {
      throw new BadBodyError(this.identifier, `Google Business Profile: ${listed.error?.message || 'could not read the account'}`);
    }
    const account = listed.accounts?.[0];
    if (!account) {
      throw new BadBodyError(this.identifier, 'This Google account does not manage a Business Profile.');
    }
    return {
      internalId: account.name,
      name: account.accountName || 'Google Business Profile',
      accessToken: token.access_token!,
      refreshToken: token.refresh_token,
      expiresIn: token.expires_in,
    };
  }

  async refreshToken(refreshToken: string): Promise<AuthTokenDetails> {
    const token = await refreshGoogleToken(
      this.getEnv('GOOGLE_CLIENT_ID'),
      this.getEnv('GOOGLE_CLIENT_SECRET'),
      refreshToken
    );
    return {
      internalId: 'google-business',
      name: 'Google Business Profile',
      accessToken: token.access_token!,
      refreshToken,
      expiresIn: token.expires_in,
    };
  }

  async post(target: PublishTarget, item: PublishItem): Promise<PublishResult> {
    const locations = await this.fetch(
      `https://mybusinessbusinessinformation.googleapis.com/v1/${target.internalId}/locations?readMask=name,title&pageSize=1`,
      { action: 'load location', headers: { Authorization: `Bearer ${target.accessToken}` } }
    );
    const listed = (await locations.json().catch(() => ({}))) as { locations?: { name: string }[] };
    const location = listed.locations?.[0]?.name;
    if (!location) {
      throw new BadBodyError(this.identifier, 'No Google Business location is available on this account');
    }
    // The posts API (v4) needs the account in the path; internalId is "accounts/{id}" and the
    // location name from the v1 API is only "locations/{id}".
    const response = await this.fetch(
      `https://mybusiness.googleapis.com/v4/${target.internalId}/${location}/localPosts`,
      {
        action: 'publish post',
        commit: true,
        method: 'POST',
        headers: {
          Authorization: `Bearer ${target.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          languageCode: 'en',
          summary: item.content.slice(0, 1500),
          topicType: 'STANDARD',
        }),
      }
    );
    const payload = (await response.json().catch(() => ({}))) as { name?: string };
    if (!payload.name) {
      throw new BadBodyError(this.identifier, 'Google Business did not return the new post');
    }
    return { releaseId: payload.name, releaseUrl: `https://business.google.com/` };
  }

  async comment(): Promise<PublishResult> {
    throw new BadBodyError(this.identifier, 'Google Business replies are not published from the composer yet');
  }

  protected override classifyError(body: string, status: number) {
    return classifyGoogleError(this.name, body, status);
  }
}

import 'server-only';
import { PINTEREST_MAX_IMAGES } from '../../../../config/channel-options';
import { pinterestProblem } from '../../../../config/publish-rules/pinterest';
import { openFile, STREAMED_UPLOAD } from '../../core/media-file';
import { BadBodyError, UnconfirmedPublishError } from '../../core/provider.errors';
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
import { PINTEREST_API_URL as API_URL, pinterestErrorMessage } from './pinterest-api';

const AUTHORIZE_URL = 'https://www.pinterest.com/oauth/';
const TOKEN_URL = 'https://api.pinterest.com/v5/oauth/token';
const PIN_URL = 'https://www.pinterest.com/pin';

const TITLE_MAX = 100;
const DESCRIPTION_MAX = 800;
const DEFAULT_BOARD_NAME = 'Podo Social';
/** The largest page Pinterest gives. */
const BOARD_PAGE_SIZE = 250;
const BOARD_MAX_PAGES = 4;

const VIDEO_UPLOAD_TIMEOUT_MS = 10 * 60 * 1000;
const VIDEO_PROCESSING_TIMEOUT_MS = 10 * 60 * 1000;
const VIDEO_POLL_INTERVAL_MS = 5000;
const VIDEO_POLL_TIMEOUT_MS = 30 * 1000;
// The cover of a video without a picture. The very first frame is often black.
const COVER_FRAME_SECONDS = 1;

interface PinterestTokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  refresh_token_expires_in?: number;
  scope?: string;
  token_type?: string;
  response_type?: string;
}

interface PinterestUserAccount {
  id?: string;
  username?: string;
  business_name?: string;
  profile_image?: string;
  account_type?: string;
}

interface PinterestBoard {
  id: string;
  name?: string;
}

interface PinterestBoardList {
  items?: PinterestBoard[];
  bookmark?: string | null;
}

interface PinterestPin {
  id?: string;
}

interface PinterestMediaUpload {
  media_id?: string;
  upload_url?: string;
  upload_parameters?: Record<string, string>;
}

interface PinterestMedia {
  status?: 'registered' | 'processing' | 'succeeded' | 'failed';
}

/** Shapes from Pinterest's OpenAPI description (v5): PinMediaSource. */
type PinMediaSource =
  | { source_type: 'image_url'; url: string }
  | { source_type: 'multiple_image_urls'; items: { url: string }[] }
  | {
      source_type: 'video_id';
      media_id: string;
      cover_image_url?: string;
      cover_image_key_frame_time?: number;
    };

export class PinterestProvider extends SocialProviderBase {
  readonly identifier = 'pinterest';
  readonly name = 'Pinterest';
  readonly scopes = [
    'boards:read',
    'boards:write',
    'pins:read',
    'pins:write',
    'user_accounts:read',
  ] as const;
  readonly requiredEnv = ['PINTEREST_CLIENT_ID', 'PINTEREST_CLIENT_SECRET'] as const;
  override readonly refreshWait = true;

  maxLength() {
    return DESCRIPTION_MAX;
  }

  async generateAuthUrl(redirectUri: string): Promise<GeneratedAuthUrl> {
    const state = this.createState();
    const params = new URLSearchParams({
      client_id: this.getEnv('PINTEREST_CLIENT_ID'),
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: this.scopes.join(','),
      state,
    });

    return { url: `${AUTHORIZE_URL}?${params}`, state, codeVerifier: '' };
  }

  async authenticate({ code, redirectUri }: AuthenticateParams): Promise<AuthTokenDetails> {
    const token = await this.requestToken(
      {
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
      },
      'exchange code'
    );
    this.checkScopes(token.scope);

    const details = await this.toAuthDetails(token);
    const boardIds = await this.listBoardIds(token.access_token);
    return { ...details, validSettings: { boardId: boardIds } };
  }

  async refreshToken(refreshToken: string): Promise<AuthTokenDetails> {
    const token = await this.requestToken(
      { grant_type: 'refresh_token', refresh_token: refreshToken },
      'refresh token'
    );

    return this.toAuthDetails({
      ...token,
      refresh_token: token.refresh_token ?? refreshToken,
    });
  }

  async post(target: PublishTarget, item: PublishItem): Promise<PublishResult> {
    const problem = pinterestProblem(item);
    if (problem) {
      throw new BadBodyError(this.identifier, problem);
    }

    const options = item.options?.pinterest;
    const boardId = options?.boardId ?? (await this.resolveBoardId(target));
    const mediaSource = await this.mediaSource(target, item);

    // Everything before this request can be repeated: nobody sees an upload without its pin.
    const response = await this.fetch(`${API_URL}/pins`, {
      action: 'publish pin',
      commit: true,
      method: 'POST',
      headers: this.apiHeaders(target.accessToken),
      body: JSON.stringify({
        board_id: boardId,
        title: options?.title ?? this.pinTitle(item.content),
        description: item.content.slice(0, DESCRIPTION_MAX),
        ...(options?.link ? { link: options.link } : {}),
        ...(options?.altText ? { alt_text: options.altText } : {}),
        media_source: mediaSource,
      }),
    });

    // Pinterest accepted the pin, so an answer without its id must not send it again.
    const pin = (await response.json().catch(() => null)) as PinterestPin | null;
    if (!pin?.id) {
      throw new UnconfirmedPublishError(this.identifier, this.name, 'No pin id in the answer');
    }

    return { releaseId: pin.id, releaseUrl: `${PIN_URL}/${pin.id}/` };
  }

  async comment(): Promise<PublishResult> {
    throw new BadBodyError(
      this.identifier,
      'Pinterest comments are not published from Podo Social'
    );
  }

  protected override classifyError(
    body: string,
    status: number
  ): ProviderErrorClassification | undefined {
    const message = pinterestErrorMessage(body);
    return message ? { kind: kindForStatus(status), message } : undefined;
  }

  /** `media` passed `pinterestProblem`: one image or more, or a video with maybe a cover. */
  private async mediaSource(
    target: PublishTarget,
    { media, options }: PublishItem
  ): Promise<PinMediaSource> {
    const images = media.filter((entry) => entry.type === 'image');
    const video = media.find((entry) => entry.type === 'video');
    if (video) {
      return {
        source_type: 'video_id',
        media_id: await this.uploadVideo(target, video),
        ...(images.length > 0
          ? { cover_image_url: images[0].url }
          : { cover_image_key_frame_time: COVER_FRAME_SECONDS }),
      };
    }
    return images.length > 1 && options?.pinterest?.carousel
      ? {
          source_type: 'multiple_image_urls',
          items: images.slice(0, PINTEREST_MAX_IMAGES).map(({ url }) => ({ url })),
        }
      : { source_type: 'image_url', url: images[0].url };
  }

  // Pinterest gives a form for its file storage, then processes the video before a pin can use it.
  private async uploadVideo(target: PublishTarget, video: PublishMedia): Promise<string> {
    const registered = await this.fetch(`${API_URL}/media`, {
      action: 'start video upload',
      method: 'POST',
      headers: this.apiHeaders(target.accessToken),
      body: JSON.stringify({ media_type: 'video' }),
    });
    const upload = (await registered.json()) as PinterestMediaUpload;
    if (!upload.media_id || !upload.upload_url?.startsWith('https://')) {
      throw new BadBodyError(this.identifier, 'Pinterest refused the video upload');
    }

    await this.sendVideo(upload.upload_url, upload.upload_parameters ?? {}, video);
    await this.waitUntilProcessed(target, upload.media_id);
    return upload.media_id;
  }

  /** On its own, so nothing of the file is held while Pinterest processes it. */
  private async sendVideo(
    uploadUrl: string,
    parameters: Record<string, string>,
    video: PublishMedia
  ): Promise<void> {
    const form = new FormData();
    for (const [name, value] of Object.entries(parameters)) {
      form.append(name, value);
    }
    // The storage ignores every field after the file, so the file goes last.
    const file = await openFile(video);
    form.append('file', file.slice(0, file.size, video.mimeType), 'video.mp4');
    // The form is signed for this one upload; the account's token stays with Pinterest's API.
    await this.fetch(uploadUrl, {
      ...STREAMED_UPLOAD,
      action: 'upload video',
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(VIDEO_UPLOAD_TIMEOUT_MS),
    });
  }

  private async waitUntilProcessed(target: PublishTarget, mediaId: string): Promise<void> {
    const deadline = Date.now() + VIDEO_PROCESSING_TIMEOUT_MS;

    while (Date.now() < deadline) {
      const response = await this.fetch(`${API_URL}/media/${encodeURIComponent(mediaId)}`, {
        action: 'check video status',
        headers: this.apiHeaders(target.accessToken),
        signal: AbortSignal.timeout(VIDEO_POLL_TIMEOUT_MS),
      });
      const { status } = (await response.json()) as PinterestMedia;

      if (status === 'succeeded') {
        return;
      }
      if (status === 'failed') {
        throw new BadBodyError(
          this.identifier,
          'Pinterest could not process the video. It must be 4 seconds to 15 minutes long.'
        );
      }
      await this.wait(VIDEO_POLL_INTERVAL_MS);
    }

    throw new BadBodyError(
      this.identifier,
      'Pinterest took too long to process the video. No pin was made, so you can try again.'
    );
  }

  private apiHeaders(accessToken: string): Record<string, string> {
    return {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    };
  }

  private basicAuthHeader(): string {
    const credentials = Buffer.from(
      `${this.getEnv('PINTEREST_CLIENT_ID')}:${this.getEnv('PINTEREST_CLIENT_SECRET')}`
    ).toString('base64');
    return `Basic ${credentials}`;
  }

  private async requestToken(
    params: Record<string, string>,
    action: string
  ): Promise<PinterestTokenResponse> {
    const response = await this.fetch(TOKEN_URL, {
      action,
      method: 'POST',
      headers: {
        Authorization: this.basicAuthHeader(),
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(params),
    });

    return (await response.json()) as PinterestTokenResponse;
  }

  private async toAuthDetails(token: PinterestTokenResponse): Promise<AuthTokenDetails> {
    const response = await this.fetch(`${API_URL}/user_account`, {
      action: 'load profile',
      headers: this.apiHeaders(token.access_token),
    });
    const profile = (await response.json()) as PinterestUserAccount;
    const username = profile.username;
    if (!username && !profile.id) {
      throw new BadBodyError(this.identifier, 'Pinterest did not return the connected account');
    }

    const boardId = await this.ensureBoard(token.access_token);

    return {
      internalId: profile.id ?? username!,
      name: profile.business_name || username || 'Pinterest',
      username: username,
      picture: profile.profile_image,
      accessToken: token.access_token,
      refreshToken: token.refresh_token,
      expiresIn: token.expires_in,
      metadata: { boardId },
    };
  }

  private async resolveBoardId(target: PublishTarget): Promise<string> {
    const fromSettings = target.settings?.boardId;
    if (typeof fromSettings === 'string' && fromSettings.length > 0) {
      return fromSettings;
    }
    return this.ensureBoard(target.accessToken);
  }

  private async listBoardIds(accessToken: string): Promise<string[]> {
    const ids: string[] = [];
    let bookmark: string | null | undefined;
    for (let page = 0; page < BOARD_MAX_PAGES; page++) {
      const query = new URLSearchParams({
        page_size: String(BOARD_PAGE_SIZE),
        ...(bookmark ? { bookmark } : {}),
      });
      const listed = await this.fetch(`${API_URL}/boards?${query}`, {
        action: 'list boards',
        headers: this.apiHeaders(accessToken),
      });
      const boards = (await listed.json()) as PinterestBoardList;
      ids.push(...(boards.items ?? []).map((board) => board.id));
      bookmark = boards.bookmark;
      if (!bookmark) break;
    }
    return ids;
  }

  private async ensureBoard(accessToken: string): Promise<string> {
    const listed = await this.fetch(`${API_URL}/boards?page_size=25`, {
      action: 'list boards',
      headers: this.apiHeaders(accessToken),
    });
    const boards = (await listed.json()) as PinterestBoardList;
    const existing = boards.items?.[0];
    if (existing?.id) {
      return existing.id;
    }

    const created = await this.fetch(`${API_URL}/boards`, {
      action: 'create board',
      method: 'POST',
      headers: this.apiHeaders(accessToken),
      body: JSON.stringify({ name: DEFAULT_BOARD_NAME, privacy: 'PUBLIC' }),
    });
    const board = (await created.json()) as PinterestBoard;
    if (!board.id) {
      throw new BadBodyError(this.identifier, 'Pinterest could not create a board for new pins');
    }
    return board.id;
  }

  private pinTitle(content: string): string {
    const firstLine =
      content
        .split(/\r?\n/)
        .find((line) => line.trim())
        ?.trim() ?? '';
    const title = firstLine || 'Pin';
    return title.slice(0, TITLE_MAX);
  }
}

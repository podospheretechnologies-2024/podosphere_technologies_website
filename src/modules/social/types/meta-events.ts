/** One notice from Meta about an ad account. */
export interface MetaAdNotice {
  id: string;
  accountName: string;
  label: string;
  /** "ad 123", when Meta said which one. */
  subject: string | null;
  message: string | null;
  at: string;
}

/** The ad that brought a person to a chat. */
export interface ChatAdSource {
  adId: string;
  title: string | null;
  at: string;
}

export interface WebhookTargetResult {
  ok: boolean;
  /** "page:123", "app:instagram", "ads:act_123". */
  target: string;
  detail?: string;
  accepted?: string[];
  /** Fields Meta does not let us have, for example because a permission is missing. */
  refused?: string[];
}

export interface WebhookRefreshResult {
  ok: boolean;
  app: WebhookTargetResult[];
  pages: WebhookTargetResult[];
  adAccounts: WebhookTargetResult[];
}

/** `leadScope` when the leads of every client go to PodoCRM. */
export const ALL_CLIENTS_LEADS = 'all';

export interface PodoCrmWhatsAppSyncStatus {
  linked: boolean;
  phoneNumberId: string | null;
  podocrmCompanyId: string | null;
  podocrmBaseUrl: string | null;
  linkedAt: string | null;
  lastPingAt: string | null;
  /** Whose leads go to PodoCRM: a client's id, `all`, or null while nobody has chosen (none go). */
  leadScope: string | null;
}

export interface PodoCrmWhatsAppLinkResult extends PodoCrmWhatsAppSyncStatus {
  /** Shown once after a successful link — never stored in client caches long-term. */
  syncSecretPreview?: string;
}

export interface PodoCrmWhatsAppHistorySyncResult {
  attempted: number;
  synced: number;
  mode: 'batch' | 'echo-fallback';
  skipped: number;
}

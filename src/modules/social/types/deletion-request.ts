export interface DeletionRequestItem {
  id: string;
  email: string;
  /** What the visitor typed; not checked. */
  workspaceName: string | null;
  /** Confirmed, and the deletion has not finished yet. */
  confirmed: boolean;
  createdAt: string;
}

export interface DeletionChannelItem {
  id: string;
  name: string;
  provider: string;
  posts: number;
}

export interface DeletionRequestsResponse {
  requests: DeletionRequestItem[];
  /** Deleted with all their data when a request is confirmed. */
  channels: DeletionChannelItem[];
}

export interface PinterestBoardItem {
  id: string;
  name: string;
}

/** Read live from Pinterest each time; only the board that somebody picks is stored, on the post. */
export interface PinterestBoardsResponse {
  boards: PinterestBoardItem[];
  /** The account has more boards than this list. */
  more: boolean;
  /** The board pins go to when the post has none, if the channel has one. */
  defaultBoardId: string | null;
}

/** Null when Pinterest gives no number. */
export interface PinterestNumbers {
  impressions: number | null;
  saves: number | null;
  pinClicks: number | null;
  outboundClicks: number | null;
}

export interface PinterestDay extends PinterestNumbers {
  /** Day in UTC, YYYY-MM-DD. */
  date: string;
  /** False while Pinterest is still counting this day, or has nothing for it. */
  ready: boolean;
}

interface PinterestAnalytics {
  /** First and last day, both included, in UTC. */
  from: string;
  to: string;
  totals: PinterestNumbers;
  days: PinterestDay[];
}

export interface PinterestAccountAnalytics extends PinterestAnalytics {
  integrationId: string;
}

export interface PinterestPinAnalytics extends PinterestAnalytics {
  postId: string;
  /** Since the pin was made, not only between `from` and `to`. */
  comments: number | null;
  reactions: number | null;
}

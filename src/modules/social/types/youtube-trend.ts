export interface YouTubeVideoItem {
  id: string;
  title: string;
  channel: string;
  link: string;
  thumbnailUrl: string | null;
  /** ISO time. */
  publishedAt: string;
  /** Null when the channel hides them. */
  views: number | null;
  seconds: number | null;
}

export interface YouTubeVideoList {
  /** In the order YouTube gave. */
  videos: YouTubeVideoItem[];
  /** ISO time. */
  readAt: string | null;
  /** Why the last read failed. */
  note: string | null;
}

export interface YouTubeTrendsResponse {
  /** False = nobody has set up a key or a channel yet. */
  isReady: boolean;
  /** Null = not read yet. */
  popular: YouTubeVideoList | null;
  topic: string | null;
  /** Null = no topic, or not read yet. */
  shortVideos: YouTubeVideoList | null;
}

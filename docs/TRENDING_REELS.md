# Trending reels: what Meta and YouTube allow, and what Podo Social does

Official pages read on 28 December 2026 (some as a copy from October 2026). "Not checked" = no page
says it, or it was not tried with a real account. No real call was made to Meta or Google.

## In short

| Way | Possible? | The catch |
| --- | --- | --- |
| 1. Top media of a hashtag | Yes, after Meta's App Review | 30 hashtags a week per account, no account name, no views, no "this is a reel", not per country |
| 2. Reels of accounts you pick | Yes, built | Business and creator accounts only |
| 3. YouTube, India | Partly, built | The popular list has only music, films and games. Nothing says what is a Short |

There is no official list of trending Instagram reels or audio, so nothing here is called that.

## 1. Hashtags (not built)

- Needs the feature **Instagram Public Content Access** and the permission **`instagram_basic`**, both
  through App Review, and business verification. [hashtag search][h], [feature][f]
- If the Page role comes from a business portfolio: also `ads_management`, `business_management` or
  `pages_read_engagement`. [top media][t]
- Only with **Facebook Login for Business**. [hashtag node][n] Our login is the plain Facebook dialog
  without a `config_id`; whether that is enough is **not checked**.
- At most **30 different hashtags in 7 days** per Instagram account; reading media counts too. [h]
- Fields of `top_media`: `caption`, `children`, `comments_count`, `id`, `like_count`, `media_type`,
  `media_url`, `permalink`, `timestamp`. **Not** the account name; no views, thumbnail or
  `media_product_type` are listed, so a reel only shows as `VIDEO`. 50 per page. [t]
- From 16 February 2027 at most 200 results per `top_media` query. [h]
- `recent_media` has only the last 24 hours. No stories, no emojis, a general error for hashtags Meta
  finds sensitive. [recent media][r], [h]
- No filter for India (none is described).

What to send to Meta: `/mnt/project-files/podo-social/meta-app-review-hashtag.md`.

## 2. Reels of accounts you follow (built)

- **Business Discovery**, with Instagram through Facebook Login. Permissions: `instagram_basic`,
  `instagram_manage_insights`, `pages_read_engagement`; and `ads_management` or `ads_read` when the
  Page role comes from a business portfolio. [reference][b] The app asks for all of these already
  (`ads_read` as an optional one).
- Business and creator accounts only, none with an age limit. [b], [guide][g]
- `view_count`: reels only and only through Business Discovery; paid and organic views, since April
  2026 also those on Facebook for reels posted to both. [media][m], [changelog][c]
- `like_count` is left out when the account hides its likes. `media_product_type` says `REELS`. [m]
- `media_url` is left out for other people's reels in many cases (since 30 July 2026). [c] We never
  use the video. `thumbnail_url` exists for videos [m]; whether it always comes for other accounts,
  and whether Instagram's servers show it inside another site, is **not checked**. The page shows an
  icon when it fails.
- Limit: Meta's platform limit, 200 calls an hour x users of the app. [rate limits][l] We use one or
  two calls per account a night, and one or two when an account is added.
- The error for a personal account is in no list of Meta. We go by code 110, subcode 2207013 and the
  words of the message: **not checked** against a real answer.
- Access: with Standard Access an app works for accounts of people with a role on it. One such
  Instagram channel is enough for the whole workspace. That Standard Access is enough to read *other*
  accounts is **not checked**; the nightly competitor sync already uses the same call.

How it works: the accounts are the competitors of "Instagram & Facebook" (`social_competitors`), at
most 20 per client from this page. The nightly analytics job reads them (`competitor-read.ts`), and
adding one reads it at once. The order uses the same rule as the rest of the page (`outliers.ts`):
likes and comments against the middle of the account's other posts of 90 days. Opening the page never
calls Meta.

"Make our own version" gives a draft idea with the kind of opening and why it probably worked. The AI
gets the text and the numbers, never the video. An answer is thrown away when it has five words in a
row of the original, the account's name, a link, or a fact that is not in the brand kit. Without an AI
key the team gets the format and the link, and the caption starts with `[HOLD]`, so it cannot go out.
Drafts go to the internal review.

## 3. YouTube, India (built)

- **The popular list changed.** Since 21 July 2025 `videos.list?chart=mostPopular` gives only the
  Trending **Music, Movies and Gaming** charts, because the Trending page ended. [history][y]
- **Shorts:** no field of a video says it is one. [video][v] `search.list` can ask for
  `videoDuration=short`; the page gives no exact length for it. [search][s] A Short is at most three
  minutes and square or vertical [help][sh], and the shape is only given to the owner. So we say
  "short videos" and show the length.
- **Quota:** since 1 June 2026 `search.list` has its own limit: **100 searches a day**, 1 each. All
  other reads share 10,000 a day, 1 each. The day starts at midnight US Pacific. [quota][q]
- **Login:** public data needs an API key *or* an OAuth token. [credentials][k] `search.list` lists
  `youtube.readonly` as enough [s], and our YouTube channels have it. So a connected channel works
  **without a new key**.
- **Rules** [policies][p]: public numbers may be kept 30 days at most; show the newest we have; no
  numbers of our own made from theirs; do not mix with other sources as if it were YouTube's; do not
  change results; link YouTube's terms; **one Google project per app**, so an API key must come from
  the same project as `GOOGLE_CLIENT_ID`.
- **Logo** [branding][br]: at least 12 px for the icon (since 15 December 2026), linked to YouTube. We
  use the icon we already have for the channel. The official file from YouTube's brand page has not
  been compared with it: **not checked**.
- That the chart answers for `regionCode=IN` today: **not checked** with a real call.

How it works (`youtube-trends.service.ts`): once a day with the other trends, the chart (1 call) and
each topic (1 search and 1 read), shared by all clients. The job uses at most 50 searches a day,
people who type a topic 40 together, and one workspace 20 of those. Lists are deleted after 7 days. Titles, order and numbers
are as YouTube gives them. "Rising" is not something YouTube tells us: these are the most watched ones
of the last 14 days.

### Setting it up

Nothing, when a YouTube channel of the workspace is connected. Without one, or to keep this apart from
a client's login (cleaner):

1. Google Cloud Console, the project of `GOOGLE_CLIENT_ID`: YouTube Data API v3 is on.
2. Credentials > Create credentials > API key. Limit it to YouTube Data API v3 and the server's IP.
3. Put it in the server's environment file as `YOUTUBE_API_KEY` and restart web and worker.

[h]: https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-facebook-login/hashtag-search
[f]: https://developers.facebook.com/docs/features-reference/instagram-public-content-access
[t]: https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-hashtag/top-media
[r]: https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-hashtag/recent-media
[n]: https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-hashtag
[b]: https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/business_discovery
[g]: https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-facebook-login/business-discovery.md
[m]: https://developers.facebook.com/documentation/instagram-platform/reference/instagram-media.md
[c]: https://developers.facebook.com/documentation/instagram-platform/changelog
[l]: https://developers.facebook.com/docs/graph-api/overview/rate-limiting/
[y]: https://developers.google.com/youtube/v3/revision_history
[v]: https://developers.google.com/youtube/v3/docs/videos
[s]: https://developers.google.com/youtube/v3/docs/search/list
[sh]: https://support.google.com/youtube/answer/15424877?hl=en
[q]: https://developers.google.com/youtube/v3/determine_quota_cost
[k]: https://developers.google.com/youtube/registering_an_application
[p]: https://developers.google.com/youtube/terms/developer-policies
[br]: https://developers.google.com/youtube/terms/branding-guidelines

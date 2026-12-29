# Photos, videos and PDFs in the chat inbox

A team member with the "Inbox" right can send files with a direct message on Instagram and Facebook. Nothing is sent by itself: auto replies stay text only.

## What Meta allows

Read on Dec 28, 2026. The app uses the Facebook login version: `graph.facebook.com/{page id}/messages` with a Page token. Most of these pages show no date; the copies we could read were from Oct 26 and 27, 2026.

| Fact | Instagram | Messenger |
| --- | --- | --- |
| Picture | PNG, JPEG, up to 8 MB [1][2] | "Images" and "GIFs" [4], up to 25 MB [5]. Formats: **unverified** |
| Video | MP4, OGG, AVI, MOV, WebM, up to 25 MB [1][2] | "Videos", up to 25 MB [4][5]. Formats: **unverified** |
| PDF | Yes, type `file`, up to 25 MB [1][2] | "Files", up to 25 MB [4][5]. PDF is not named: **unverified** |
| Several in one message | Pictures only, up to 10 [1][2] | Pictures only, up to 30 [4] |
| Text with a file | Not described | `text` or `attachment` [5] |
| Time | 24 hours after the person's message, up to 7 days after an ad [1] | The same [4] |
| Permission | `instagram_manage_messages`; ours needs no new one [2] | `pages_messaging` [4] |

- GIF on Instagram: the upload page [3] lists it, the send pages [1][2] do not. **Unverified**, so we send a still JPEG and tell the sender.
- First private message after a comment: Instagram's page (updated Jun 30, 2026) [6] shows text only and says nothing about files. **Unverified**, so text only here.
- Answer under a comment: Instagram documents only `message` [7]. Facebook's Comment page lists `attachment_url` for creating comments but does not describe an answer under a comment [8]. **Unverified**, so text only on both.
- Echoes (page updated Mar 18, 2026) [9] carry the message id. Whether several pictures in one message give one echo or several is not said: **unverified**.
- How fast Meta must be able to fetch a file, and which file name the person sees for a PDF: not said. Our address ends in a random name, so the person may see that and not the original name.

1. https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/messaging-api
2. https://developers.facebook.com/documentation/business-messaging/instagram-messaging/features/send-message
3. https://developers.facebook.com/documentation/business-messaging/instagram-messaging/features/attachment-upload
4. https://developers.facebook.com/documentation/business-messaging/messenger-platform/send-messages
5. https://developers.facebook.com/docs/messenger-platform/reference/send-api/
6. https://developers.facebook.com/documentation/instagram-platform/private-replies
7. https://developers.facebook.com/documentation/instagram-platform/comment-moderation
8. https://developers.facebook.com/docs/graph-api/reference/comment
9. https://developers.facebook.com/documentation/business-messaging/messenger-platform/webhooks/webhook-events/message-echoes

## What we do

- The stricter limit counts for both: pictures JPEG or PNG up to 8 MB (GIF as it is on Messenger), MP4 and PDF up to 25 MB, 10 files in one reply. WebP, AVIF, TIFF and pictures over 8 MB become a JPEG. HEIC and MOV are refused with advice.
- `POST /api/social/inbox/{id}/files` stores one file and answers with a signed token for that chat only (24 hours). `POST .../reply` takes the tokens in `files`. Same right as a reply.
- The file is stored like post media, at an address nobody can guess but anyone with the link can open: Meta has to fetch it. It gets no media library row.
- Each file is a message of its own, in order, and the text comes last. So every message has its own id, an echo is recognised, and a send that stops half way is shown as it is: "2 of 3 sent", with only the rest kept in the upload tray.
- The same upload is never sent twice in a chat. When a web server in between gave up and the person presses send again, the answer names the files that already went out.
- Everything we can check is checked before the first file goes out. No new part starts after 30 seconds, so the request is not cut off without an answer.

## Showing them

- `social_inbox_messages.media` holds `[{ type, url, name }]`. `body` keeps a line such as `[Image]` for search, the list and AI. Older rows only have `[Image] https://...`; `lib/inbox-media.ts` reads those too.
- Only our own files and Meta's servers (`fbcdn.net`, `cdninstagram.com`, `fbsbx.com`, https) are loaded. Any other link stays text. The app has no Content-Security-Policy for its pages today; if one is added, `img-src` and `media-src` need `'self'` and these three hosts with their subdomains.
- Meta's links stop working after some time. We keep no copy, so the chat then says "Picture no longer available".
- When a person takes a message back, its pictures are dropped with its text.

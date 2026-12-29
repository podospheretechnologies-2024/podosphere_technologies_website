# Chat service: one inbox for all clients' Instagram, Facebook and website chats

Screen: Dashboard > Social > Inbox, tabs **Chats**, **Auto replies**, **Website chat**, **Saved replies** and **Report**.

## Parts

| Part                                | File (under `src/modules/social/server/inbox/`)                          |
| ----------------------------------- | ------------------------------------------------------------------------ |
| Saving an incoming message, once    | `store-inbound.ts`                                                       |
| Sending through a messaging service | `inbox-channels.ts` (list), `meta-channel.ts` (Instagram, Facebook)      |
| Which rule answers                  | `inbox-auto.match.ts` (no database, no network)                          |
| Checks on an AI answer              | `inbox-auto.guard.ts`                                                    |
| Posts a rule can be limited to      | `inbox-auto.posts.ts`                                                    |
| Answering, limits, hand-over        | `inbox-auto.service.ts`, run by the worker through `inbox-auto.queue.ts` |

## Rules that must stay true

- Auto replies are off for every client until an admin switches them on for that client.
- A client's rules only answer messages to that client's own accounts. Accounts without a client never answer.
- One automatic action per message: the row in `social_inbox_auto_logs` is written before sending, and its unique key stops a second one.
- When a person answers, or the customer asks for one, auto replies stay quiet in that chat until it is closed or switched back on.
- Greetings and closed-hours messages do not count as an answer. The chat stays in "Waiting".
- Replies under a comment never get an automatic answer. Our own answers arrive that way, and answering them would never end.
- An AI answer with an unknown number, an unknown link or a blank is kept as a draft.
- Team notes and labels never go to the client portal.

## A private message after a comment

Example: "Comment DEMO and we'll message you". The rule answers comments, has the word `demo` and a private message, and can be limited to one post.

- **One post.** `postExternalId` on the rule is the post's id at Meta. A comment webhook names it: `media.original_media_id` or `media.id` on Instagram (the first one points from a boosted copy to the real post), `post_id` on Facebook. It is stored on the message. A rule for the post wins over every general rule. A comment stored without a post only gets general rules.
- **Which posts can be picked.** The 30 latest from the analytics sync (every two hours, also posts made elsewhere), plus posts published from here since. A Facebook video published from here shows up after the sync: publishing returns the id of the video, comments name the post around it.
- **Albums.** A Facebook comment on a single photo of an album may name that photo instead of the post. Then only general rules answer.
- **Words.** Whole words, in any script. Capitals, accents on Latin letters, and `#`, quotes or emoji around a word do not matter. `c++`, `c#` and `.net` keep their signs. In a number, the letter O counts as 0. Hindi vowel signs always count.

## Our own limits

| Limit                                        | When it is reached                                         |
| -------------------------------------------- | ---------------------------------------------------------- |
| 5 automatic messages an hour in one chat     | Nothing more goes out (loop protection)                    |
| 200 an hour for one client                   | The message is left to the team                            |
| 150 an hour, comments with a private message | The comment waits in the queue, 15 to 20 minutes each time |

A comment waits too when Meta still says "too fast" after three tries. For ten minutes no other comment of that account asks Meta then. It can wait until one hour before Meta's 7 days end. Comments that did not wait get no automatic answer after 24 hours. After each wait everything is checked again: the switch, a person's answer, a hidden, deleted or edited comment, a chat the team closed, and the one-action-per-comment key. Only the rule that made it wait may still answer, and a person who commented twice meanwhile gets the same private message once. The working hours of the moment the person wrote decide.

Each public answer and each private message counts, so 150 is about 75 comments an hour. Meta documents 750 private messages an hour for one Instagram account, but OpenReply saw accounts blocked at about 85 to 134.

Instagram does not tell us when a comment is deleted or hidden in its own app. Meta then refuses the private message, and it is recorded as failed.

## Meta's limits

- Direct message: within 24 hours of the person's last message.
- Photos, videos and PDFs: only in a direct message, see `INBOX_FILES.md`.
- Private message after a comment: one per comment, within 7 days. For Instagram it goes through the linked Facebook Page and needs `pages_messaging`, so connect the Page as well as the Instagram account.
- Customers without a role on our Meta app need Advanced Access (App Review), see `META_APP_REVIEW.md`.
- Replies typed in Messenger itself are only seen when the Page is subscribed to `message_echoes`. That field is not in `PAGE_WEBHOOK_FIELDS` yet.

## Website chat

A visitor of a client's website writes to the team, and the chat shows in this inbox. The browser never calls Podo Social: it talks to the website's own server, which calls the public API with a secret key.

| Part                                              | File                                                       |
| ------------------------------------------------- | ---------------------------------------------------------- |
| Key check, start, send, poll, end, delete         | `server/website-chat/website-public.service.ts`            |
| Around every public call: errors, size, no cache  | `server/website-chat/website-route.ts`                     |
| Rules for the text and the fields                 | `server/website-chat/website-chat.schema.ts`               |
| Creating a website and its key, deleting for good | `server/website-chat/website-admin.service.ts`             |
| Daily deletion of old chats                       | `server/website-chat/website-cleanup.ts`, job in `alerts/` |
| The team's answer                                 | `server/inbox/website-channel.ts` (stored, then polled)    |
| Tables                                            | `social_website_channels`, `social_website_visitors`       |

Rules that must stay true:

- Off by default: with no channel or a wrong key every public call answers `404`, and nothing is stored. While a channel is switched off, no chat can start (`404`) and no message is taken (`503`), but a visitor can still read, end and delete a chat they already have.
- Only SHA-256 hashes of the key and of the visitor's token are stored. The key is shown once.
- A chat is reachable only with its own token and its own website's key. A wrong key, id or token gets the same answer, and it is checked before the body is read.
- A request with an `Origin` header is refused: a key that ended up in front-end code must not work.
- No visitor IP address, browser or cookie is stored or logged. Errors are logged by kind only, because a database error can quote what was written.
- The bell, emails and the audit log never hold the visitor's words, name or phone. They stay when a chat is deleted.
- No website chat text goes to the AI service, and auto reply rules never answer on a website.
- The visitor gets messages and the first name of who answered. Never notes, labels, the assignee or the bot transcript.
- A chat is deleted for good 180 days after its last message, or earlier when the visitor or an admin deletes it. The visitor is told this number (`WEBSITE_CHAT_KEEP_DAYS`).

### Public API

Base: `/api/public/website-chat`. Every call sends `Authorization: Bearer {key}` and never an `Origin` header. Conversation calls also send `X-Visitor-Token: {token}`. Time out after 4 seconds, and never repeat a start by yourself.

| Step            | Call                                      | Body                                                                                                 | Success                                                                             |
| --------------- | ----------------------------------------- | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| May I offer it? | `GET /status`                             |                                                                                                      | `200 { active, open, hoursText }`                                                   |
| Start           | `POST /conversations`                     | `{ consent: true, consentVersion, message: { id, text }, transcript?, page?, lang?, name?, phone? }` | `201 { conversationId, visitorToken, message: { id, createdAt }, open, hoursText }` |
| Visitor writes  | `POST /conversations/{id}/messages`       | `{ id, text, name?, phone? }`                                                                        | `201`, or `200` for a repeated id: `{ message: { id, createdAt } }`                 |
| New answers     | `GET /conversations/{id}/messages?after=` |                                                                                                      | `200 { messages: [{ id, from, name, text, createdAt }], ended, open }`              |
| Done            | `POST /conversations/{id}/end`            |                                                                                                      | `200 { ended: true }`                                                               |
| Delete          | `DELETE /conversations/{id}`              |                                                                                                      | `204`                                                                               |

- `message.id`: 8 to 64 of `A-Z a-z 0-9 _ -`, made by the browser. The same id comes back when polling.
- `transcript`: `[{ from: 'visitor' | 'bot', text }]`. The last 20 lines are kept, 300 characters each.
- `after`: the `createdAt` of the last message received. Messages of that time and of the 2 seconds before it come again: drop ids you already have. Without `after`: the last 50 messages.
- Errors are `{ error }`: `400` bad body, `403` called from a browser, `404` wrong key, conversation or token, `409` chat ended, `413` over 32 KB, `429` too many, `503` the chat is switched off for now.
- Limits: 60 new chats an hour and 500 a day per website; 20 messages in 5 minutes and 200 a day per chat; 60 polls a minute per chat. The website's server needs its own limit per visitor.

## WhatsApp from RockitCRM (not built)

WhatsApp chats stay in RockitCRM for now. To show them here later:

1. Write a channel for `whatsapp` that implements `InboxChannel` and calls RockitCRM's API. Its two comment functions can throw "not supported".
2. Register it in `CHANNELS` in `inbox-channels.ts`.
3. Add a signed webhook route for RockitCRM's incoming messages and pass each one to `storeInbound` with `platform: 'whatsapp'` and `kind: 'dm'`.
4. Add `whatsapp` to `INBOX_PLATFORMS` in `config/inbox.ts`, so rules and filters can use it. (A platform without auto replies goes into `INBOX_FILTER_PLATFORMS` only.)

Needed from RockitCRM: an API to send a message, a webhook for new messages, and which number belongs to which client.

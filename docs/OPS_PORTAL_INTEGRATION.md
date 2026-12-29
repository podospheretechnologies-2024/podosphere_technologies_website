# Operations portal integration

Podo Social and the Operations portal keep separate databases and talk over HTTPS.

## Setup

1. Deploy the database migration (`pnpm db:deploy`) and restart **both** the web app and the worker.
   Events are delivered by the worker.
2. In Podo Social, as OWNER or ADMIN: Settings → Operations portal. Enter the portal address and
   click Connect. Copy the API key and webhook secret (shown once).
3. In the portal: Setup > Podo Social. Paste the Podo Social address, key and secret.
4. In the portal, click "Send test event" and check that the last event time updates.

Notes:

- The workspace plan must include API access.
- Single sign-on into an OWNER account works only when an OWNER connected (or last rotated) the link.
- WhatsApp uses the agency number: a connected number assigned to no client ("agency-shared").
  Without one, the server-wide `WHATSAPP_PHONE_NUMBER_ID` is used, only for the organization of a
  platform admin and only while it is not connected as a client's line.
- `APP_URL` must be the public address: it is used in sign-in and report links.
- Local development only: `OPS_PORTAL_ALLOW_PRIVATE_URL=true` lets the portal address be
  `http://localhost:…`. It works only when `APP_URL` is on `localhost` or `127.0.0.1` and
  `NODE_ENV` is not production.

## Endpoints (`Authorization: Bearer ps_live_…`, organization-wide key)

Errors are `{ "message": string }`.

| Method and path | Purpose |
|---|---|
| `GET /api/v1/ops/ping` | Check the key; organization details |
| `POST /api/v1/ops/test-webhook` | Queue a `link.test` event |
| `GET`, `POST /api/v1/ops/clients` | List clients; link or create |
| `PATCH /api/v1/ops/clients/:id` | Rename, set WhatsApp number |
| `DELETE /api/v1/ops/clients/:id/link` | Unlink (the client is kept) |
| `GET /api/v1/ops/clients/:id/metrics?from&to` | Results for up to 92 days |
| `GET /api/v1/ops/clients/:id/posts?from&to` | Scheduled, waiting, published and failed posts, up to 92 days |
| `GET /api/v1/ops/clients/:id/whatsapp/thread` | Agency chat with the client |
| `POST /api/v1/ops/clients/:id/whatsapp/messages` | Send text (24h window) or template |
| `GET /api/v1/ops/whatsapp/templates` | Approved templates |
| `PUT /api/v1/ops/desk` | Mirror the portal Client Desk (send `X-Podo-Sync-Id`) |
| `GET /api/v1/ops/portal-requests`, `PATCH …/:id` | Client requests |
| `GET /api/v1/ops/tasks` | Unfinished growth desk tasks of linked clients, for the portal's HR page |
| `POST /api/v1/ops/sso` | One-time sign-in link (`sso:issue`) |

## Events sent to the portal

`POST {portal}/api/integrations/podo-social/webhook`, signed with
`X-Podo-Signature: t=<unix>,v1=<hex HMAC-SHA256(secret, "<t>.<body>")>`. 12 attempts with
exponential backoff over about a day (failed jobs are kept 30 days), no redirects, 10s timeout.

`link.test`, `portal_request.created`, `post.failed`, `post.changes_requested`, `post.approved`,
`whatsapp.message.received`, `lead.created`.

`lead.created` is sent when a Facebook / Instagram form lead or a WhatsApp ad lead is saved, only for
a linked client whose "Share new leads" switch (Clients > Portal control) is on. It is off by default,
is not copied between clients, and goes off when the client is unlinked. Only ids are queued: the
details are read when the event is sent, and it is dropped if by then the switch is off or the client
or the portal is no longer the one it was queued for. `data` is
`{ lead: { id, name, email, phone, source, formName, adName, campaignName, channelName, answers: [{ question, answer }], createdAt } }`:
at most 20 answers, `null` for what is not known.

## Behaviour

- **Chosen clients only.** Events, client requests and Client Desk rows are shared only for clients
  linked in the portal's client mapping. A new connection shares none; only new keys for the
  same portal address keep the links. Of the other clients the portal gets the name, to choose from.
- **Read-only rows.** Client Desk rows mirrored from the portal are read-only while the link is
  active. After a disconnect they are editable again; after a reconnect the rows of
  clients that are linked again are taken over, with local changes overwritten, and the other rows
  are removed, including bills typed on them while disconnected.
- **Duplicates.** A hand-entered row for a client that also has a mirrored row is flagged and left
  out of dashboard and collections totals while the link is active. Nothing is deleted.
- **Payment reminders.** Mirrored bills are not sent as WhatsApp reminders unless "Send WhatsApp
  payment reminders for bills mirrored from the Operations portal" is on (off by default). When on,
  lost, on hold and completed clients are skipped, and only mirrored bills are used for a client
  that has them. Disconnecting stops them.
- **Client requests.** A new request also shows in Podo Social's notification bell, for owners,
  admins and members who may approve for that client. It is never emailed. If the client is not
  linked in the portal, owners and admins see a line saying so at the client's requests; link it in
  the portal under Setup > Podo Social > Client mapping.
- **Request status.** `in_progress` never replaces `done` or `declined`, and `done` never replaces
  `declined`. The answer is then 200 with the unchanged request, so check `status` in it.
- **Desk sync.** One run per organization at a time: a different `X-Podo-Sync-Id` gets 409 until
  the final chunk (`fullSync: true`) or 5 quiet minutes.
- **Single sign-on.** The link opens a confirmation page; the user clicks Continue to sign in.
- **Agency thread.** Shows the messages that used the agency number; the 24h window follows the
  client's last message to that number, and `whatsapp.message.received` fires only for it. With
  several agency-shared numbers, the one connected first is the agency number. After changing it,
  messages on the previous number leave the thread.
- **Client posts.** Only for a client linked in the portal, otherwise 404. One entry per channel
  post, oldest first, at most 100 past and 100 coming
  ones, nearest to now; `truncated` is true when some were left out. `status` is
  `scheduled`, `internal_review` (waiting for the team), `client_review` (waiting for the client),
  `published` or `failed`. Drafts, posts sent back for changes, thread replies and posts of removed
  channels are not listed. `publishAt` is the planned time. `publishedAt` is null until the post is
  found on the platform by the insights sync.
- **Thread paging.** `before=<createdAt>` of the oldest message shown; add `beforeId=<id>` for an
  exact cursor. A page may exceed `limit` so that messages sharing a timestamp stay together.

## Limits

- **Older WhatsApp messages** (stored before the business number was recorded) cannot be told
  apart. They stay in the thread, so it may include old messages exchanged through a client's own
  number. They open the 24h window only while the chat has no newer, numbered message.
- **A chat filed under a different client** (the contact also writes to that client's number) shows
  only messages known to have used the agency number, reports the window as closed and cannot be
  messaged (422), because the reply would appear in that client's inbox.
- Google Ads results are not stored by Podo Social, so metrics do not include them.
- Ad spend is in each ad account's own currency and is added up as is.

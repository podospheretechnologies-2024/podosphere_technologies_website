# Operations Portal ↔ Podo Social link

The Operations Portal (repo `podo_management`, operations.podospheretechnologies.com) and Podo Social
(repo `podosphere_technologies_website`, social.podospheretechnologies.com) are linked in three ways:

1. **One login.** Staff (admin / employee) click **Open Podo Social** in the portal top bar and land in
   Podo Social already signed in. The portal backend signs a 60-second, single-use token; the browser
   POSTs it to Podo Social `POST /api/link/ops-portal/sso`, which signs the user in to the linked workspace.
   An existing Podo Social user with the same email keeps their role; a new one is created
   (portal admin → ADMIN, everyone else → MEMBER with no client access until granted). Portal clients
   are not signed in this way; they keep their Podo Social client-portal login.
2. **Linked clients.** On a portal client page, **Link to Podo Social** ties the portal client
   (`users.id`, role `client`) to a Podo Social client (`social_customers.portal_client_id`), either an
   existing one or a new one created with the client's company name.
3. **Signed data sync.** The client page shows Podo Social numbers for the linked client: scheduled posts,
   published and failed in the last 30 days, posts waiting for approval and leads in the last 30 days,
   with an **Open in Podo Social** button that opens that client's calendar.

## Signing scheme ("Podo Link v1")

One shared secret, `PODO_LINK_SECRET`, with the same value on both servers (`openssl rand -hex 32`).

- SSO token: `base64url(payloadJson).base64url(HMAC-SHA256(secret, "sso." + base64url(payloadJson)))`,
  payload `{ v:1, typ:"sso", iss:"podo-portal", aud:"podo-social", sub, email, name, role, position, tenantId, iat, exp, jti }`.
  At most 120 seconds long (the portal uses 60); each `jti` is accepted once (Redis).
- Server-to-server calls: headers `x-podo-link-timestamp` (unix seconds) and
  `x-podo-link-signature` = hex `HMAC-SHA256(secret, "${timestamp}.${METHOD}.${path}.${rawBody}")`,
  accepted within 5 minutes.

Code: `backend/services/podoLinkSignature.js` (portal) and
`src/modules/ops-link/server/link-signature.ts` (Podo Social). Keep the two in step.
RockitCRM can join later with the same scheme and its own audience (e.g. `aud: "rockit-crm"`).

## Endpoints

Podo Social (all under `/api/link/ops-portal`):

| Method | Path | Auth | What it does |
|---|---|---|---|
| GET/POST | `/sso` | SSO token | Signs the user in, redirects to `/dashboard` (or a `next` path under `/dashboard`) |
| GET | `/clients` | signed | Podo Social clients not linked to a portal client yet |
| POST | `/clients` | signed | `{ portalClientId, name, socialCustomerId? }` link or create |
| GET | `/clients/:portalClientId/summary` | signed | Numbers for the portal client page |

Portal (all under `/api/podo-social`, portal JWT):

| Method | Path | Who | What it does |
|---|---|---|---|
| GET | `/status` | any signed-in user | `{ enabled }`, hides the buttons when the link is off |
| POST | `/sso` | admin, employee | `{ url, token }` for the browser to POST |
| GET | `/clients/unlinked` | admin | Proxy of Podo Social `GET /clients` |
| POST | `/clients/:clientId/link` | admin | Link this portal client (optional `socialCustomerId`) |
| GET | `/clients/:clientId/summary` | admin | Proxy of the summary |

## Setup (nothing changes until this is done)

Podo Social `.env`:

```
PODO_LINK_SECRET=<same 64-char hex on both servers>
PODO_LINK_ORG_SLUG=<slug of the Podosphere workspace in Podo Social>
```

Then `pnpm db:deploy` (adds `social_customers.portal_client_id`), build locally, deploy as usual.

Portal backend `.env`:

```
PODO_LINK_SECRET=<same value>
PODO_SOCIAL_URL=https://social.podospheretechnologies.com
# optional: only these portal tenant ids may use the link
PODO_LINK_TENANT_IDS=1
```

No portal database change is needed. Rebuild the portal frontend locally (`npm run build` in `frontend/`)
and push the build, as usual (never build on the Lightsail box).

If either side is missing its env values, its endpoints answer 503 and the portal hides the buttons.

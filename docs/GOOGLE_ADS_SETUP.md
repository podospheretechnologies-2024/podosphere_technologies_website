# Google Ads connector setup (Podo Social)

Operator checklist to take the Google Ads connector live. Paths are relative to this repo.
Do **not** change Google console settings from this doc — use it to verify what the code needs, then configure the consoles yourself.

> **22 Oct 2026:** the connector code is complete (migration `20261019100000_google_ads_connector`).
> Google Ads runs on its **own** Cloud project and OAuth client — `podo-social-ads`, inside the
> `podospheretechnologies.com` organization, owned by `info@podospheretechnologies.com`.
> It is deliberately separate from the personal-account project that still owns `GOOGLE_CLIENT_ID`
> (YouTube, Business Profile, Sheets), so neither can break the other.
> What remains is the **Explorer access application** and connecting once.

The connector reads, and since 27 Dec 2026 an **admin** can also make three kinds of change from the
Google tab: pause or turn on (campaign, ad group, ad), change a campaign's own daily budget, and
exclude a search term. Everything else stays in Google Ads. See §8 for the safety rules, §9 for what
is confirmed by Google's docs, and §10 for the first try on a real account. The pages
read our database; Google is asked by a job and by **Refresh** (§2).

---

## 1. What the code already does

| Step | Implementation |
|------|----------------|
| Start OAuth (admin only) | `src/app/api/social/ads/google/connect/route.ts` → `googleAdsService.getConnectUrl` |
| OAuth callback → token exchange | `src/app/api/social/ads/google/callback/route.ts` → `completeConnect` |
| CSRF state (Redis, 1h TTL) | `src/modules/social/server/google-ads/google-ads-oauth-state.ts` |
| Access-token refresh | `getValidAccessToken` in `google-ads-client.ts` (refresh token stored encrypted) |
| Account discovery | `discoverAccounts` — `customer` then `customer_client` for manager logins |
| Spend / campaigns / ad groups / ads | `googleAdsService.overview`, added up from the saved days in `google-ads-overview.ts` |
| Reading and saving the days and the lists | `google-ads-sync.ts` (GAQL via `googleAds:searchStream`) |
| Job `google.ads.sync`, every 3 hours | `google-ads.worker.ts`, queue `social-google-ads-queue`, started in `src/worker/index.ts` |
| Counting the calls, stopping at a limit | `google-ads-limits.ts` (Redis: `gads:ops:<day>`, `gads:stop`) |
| Extra tables, saved for a day | `google-ads-report.service.ts` → `accounts/[id]/report?view=…` |
| Changes (admin only) | `google-ads-write.service.ts` → `accounts/[id]/status`, `/budget`, `/exclude-term` |
| Log of the changes | `ad_change_logs` with `adAccountId = google:<customer id>` → `accounts/[id]/change-log` |
| Map an account to a Podo client | `assignAccount` → `social_google_ads_accounts.customerId` |
| Status + missing-env surface | `getStatus` → `src/modules/social/components/ads/google-ads-panel.tsx` |

Tables: `social_google_ads_connections` (one per organization), `social_google_ads_accounts`,
`social_google_ads_daily` (numbers per day), `social_google_ads_entities` (campaigns, ad groups, ads),
`social_saved_answers` (extra tables, and how far an account was read). A disconnect deletes them all;
signing in again keeps them.
Tokens are encrypted at rest via `src/shared/lib/crypto.ts`.

---

## 2. Access level — per Cloud project, not a developer token

Google **sunset developer tokens on 9 September 2026**. API access level is now granted to the
**Google Cloud project** that issued the OAuth credentials.

| Level | Covers | Notes |
|-------|--------|-------|
| Test | Test accounts only | Granted by completing API sign-up |
| **Explorer** | Test + production | Capped ~2,880 operations/day. **Enough for this dashboard.** |
| Basic | Test + production | Higher cap; also requires completed brand verification |
| Standard | Test + production | No operation cap |

**Action:** in Google Cloud Console, open **`podo-social-ads`**
→ **Google Ads API** → **Access levels** → **Manage** → apply for **Explorer**.
Apply there, not in the Google Ads API Center.

Opening a page, or other dates, costs no call. One read of an account is 3 calls for the numbers,
whatever the number of days, and 3 for the list of campaigns, ad groups and ads:

| When | Calls |
|------|-------|
| First time an account is opened, or read by the job (90 days) | 6 |
| Job, every 3 hours: the last 2 days, 30 days once a day, 90 days once a week | 3 |
| Job, every 6 hours: the list as well | + 3 |
| **Refresh**, at most once in 5 minutes per account | 6 |
| Days older than the saved ones, once per 180 days (Google keeps 37 months) | 3 |
| Extra tab: first time for these days, a day later, or **Refresh** (2 for search terms, places and campaign numbers). "Last 7 days" is other days after midnight | 1 |
| Growth desk or a report, when only the end of its dates was not read yet; at most once in 5 minutes per account | 6 |
| Form answers, every time they are opened; **Refresh** there at most once a minute per account | 1 |
| Pause, turn on or exclude a term (read, check, change) | 3 |
| Change a budget | 4 |
| Pause, turn on or budget, when Google gave no clear answer: read back once | + 1 |

That is 36 calls a day for an account with spend and 6 for one without a cost in 7 days, or that Google
closed or refuses: those are read once a day. An account that was read today and fails after that is still
tried every 3 hours until the day has ended, and after a passing failure (Google down, no connection) until
its numbers are 36 hours old. After a new sign-in or **Sync accounts** the next job tries
again. Google counts a refused call too, and counts per Cloud project, so for all workspaces together. The
job stops at 2,304 calls, 80% of the day, which is enough for about 60 accounts with spend; the rest is
for people. When Google says that a limit is reached, nothing is read until the time it gives. Without a
time: until midnight in Los Angeles for the limit of the day, 2 minutes for one that Google Ads calls
temporary, 15 minutes for a 429 without a reason. The pages keep showing the saved numbers.
Changes are not stopped by this.

Conversions are booked on the day of the click and can come up to 90 days later, which is why older days
are read again. A change made here is in the saved list at once.

---

## 3. OAuth client — Ads has its own

The connector uses `GOOGLE_ADS_CLIENT_ID` / `GOOGLE_ADS_CLIENT_SECRET` when they are set, and
falls back to `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` when they are not
(`oauthClient()` in `google-ads.service.ts`).

Use the dedicated pair. The shared `GOOGLE_CLIENT_*` client is consumed by **four** integrations —
YouTube and Google Business Profile (`.../integrations/providers/google/google.provider.ts`),
Google Sheets (`.../google-sheets/google-sheets.service.ts`) and Ads — so replacing it would
invalidate every stored refresh token and force all of them to reconnect.

| Item | Value |
|------|-------|
| Cloud project | `podo-social-ads` (org `podospheretechnologies.com`) |
| Client name | `Podo Social — Google Ads`, type **Web application** |
| Redirect URI (prod) | `{APP_URL}/api/social/ads/google/callback` |
| Redirect URI (local) | `http://localhost:3000/api/social/ads/google/callback` |
| JavaScript origins | **none** — the exchange is server-side; origins reject a path |
| Scopes requested | `openid`, `email`, `profile`, `https://www.googleapis.com/auth/adwords` |
| Consent flow | `access_type=offline`, `prompt=consent` (needed for the refresh token) |

Add `https://www.googleapis.com/auth/adwords` under **Data Access** on the consent screen, or the
grant comes back without it and the callback rejects it.

**Audience is `Internal`.** Only `@podospheretechnologies.com` accounts can authorize, which is all
this design needs — the client ad accounts are reached through the MCC, not by clients signing in.
Internal skips Google's OAuth verification entirely and keeps refresh tokens from expiring, even
though `adwords` is a sensitive scope. Switching to *External* later (so outside clients could
connect their own Ads accounts) means verification, and in *Testing* refresh tokens die every 7 days.

The callback rejects a grant that comes back without the `adwords` scope, with:
`Google Ads access was not granted. Allow the Google Ads permission and try again.`

---

## 4. Environment

| Var | Required | Purpose |
|-----|----------|---------|
| `GOOGLE_ADS_CLIENT_ID` | ✅ | OAuth client from `podo-social-ads` |
| `GOOGLE_ADS_CLIENT_SECRET` | ✅ | Its secret |
| `GOOGLE_CLIENT_ID` / `_SECRET` | ⬜ | Fallback only, used when the two above are blank |
| `APP_URL` | ✅ | Builds the redirect URI; must match the console exactly |
| `GOOGLE_ADS_LOGIN_CUSTOMER_ID` | ⬜ | Manager (MCC) customer id, **digits only, no dashes**. Sent as `login-customer-id`. |
| `GOOGLE_ADS_API_VERSION` | ⬜ | Defaults to `v24` (sunset ~May 2027). Set to `v25`/`v26` to move up. |
| `GOOGLE_ADS_DEVELOPER_TOKEN` | ⬜ | Legacy only. Sent as `developer-token` when set, omitted when blank. |

`isConfigured()` is satisfied by a client id + secret alone (either pair). With those set the
**Connect Google Ads** button is enabled; no developer-token application is needed.

---

## 5. Connect and verify

1. Sign in as `OWNER` or `ADMIN` (all Google Ads routes call `requireRole('ADMIN')`).
2. Open the Ads page → **Google** tab → **Connect Google Ads**.
3. Grant the Google Ads permission. The callback returns to the Ads page with `googleAds=connected`.
4. Accounts are discovered and saved immediately on connect. **Sync accounts** re-runs discovery.
5. Assign each ad account to a Podo client so client-scoped users see only their own spend.

Redis must be running — the OAuth state lives there, and a missing state fails with
`Invalid or expired Google authorization state`.

---

## 6. Troubleshooting

| Symptom | Cause / fix |
|---------|-------------|
| Connect button disabled | No OAuth client id/secret in either pair; the panel lists which var to set |
| `Error 403: org_internal` | Signed in with a Google account outside `podospheretechnologies.com` (§3) |
| `redirect_uri_mismatch` | Console URI ≠ `{APP_URL}/api/social/ads/google/callback` (scheme, port and trailing path must match) |
| `Google Ads access was not granted` | The `adwords` checkbox was unticked on the consent screen |
| `Invalid or expired Google authorization state` | Redis restarted, or the flow took over 1h |
| `Google session expired` (401) | Refresh token missing or revoked — connect again (`prompt=consent` reissues it) |
| `Google Ads: ...` 403 with a quota/access message | Cloud project still at **Test** level — apply for Explorer (§2) |
| No accounts after connect | The login has no accessible accounts, or a manager login needs `GOOGLE_ADS_LOGIN_CUSTOMER_ID` |
| `Google Ads rate limit reached` (429), or a note that the limit is reached | Explorer daily cap or a short limit — reading goes on by itself (§2) |
| Numbers are hours old | Is the worker running? Look for `[google-ads-worker]` in its log |
| 404 on the Ads routes | `canUseAds(organization)` is false for this org |

Google's errors are surfaced verbatim (`Google Ads: <detail>`) by `adsRequest`, so the message in
the UI is the message Google returned. The client portal never shows it.

---

## 7. Still open

- [x] Cloud project `podo-social-ads` created under the org, Google Ads API enabled (§2)
- [x] OAuth consent screen configured, audience **Internal** (§3)
- [x] OAuth client `Podo Social — Google Ads` created with both redirect URIs (§3)
- [ ] Add scope `https://www.googleapis.com/auth/adwords` under **Data Access** (§3)
- [ ] Apply for **Explorer** access: Google Ads API → Access levels → Manage (§2)
- [x] Put the client id + secret in `.env` as `GOOGLE_ADS_CLIENT_ID` / `GOOGLE_ADS_CLIENT_SECRET` (§4) — dedicated client, distinct from the shared `GOOGLE_CLIENT_*`
- [ ] Link the 4 client ad accounts into MCC `987-922-1937` — it currently has none
- [ ] Set `GOOGLE_ADS_LOGIN_CUSTOMER_ID=9879221937` once they are linked (§4)
- [ ] Connect once in prod and assign ad accounts to clients (§5)
- [ ] Admin marketplace dashboard still shows **sample** Google data (`src/modules/admin/data/marketplace-ads.sample.ts`) — not wired to this connector
- [ ] Longer term: migrate the personal-account project that owns `GOOGLE_CLIENT_ID` into the org,
      so YouTube / Business Profile / Sheets stop depending on a personal Gmail
- [ ] `v24` is pinned; move to `v25`/`v26` before the ~May 2027 sunset

---

## 8. Changes from Podo Social: the safety rules

Same rules as the Meta side (`server/ads/ads-write.service.ts`); the shared part is
`server/ads/ads-change.ts`.

- Only `OWNER`/`ADMIN`, only in the client scope, and only with `confirm: true` in the request, which
  the dialog sends after the person said yes.
- The live object is read first and must be in that customer account, by its resource name.
- One change at a time per object (Redis lock).
- Every change has a row in `ad_change_logs`, written before Google is asked, also when it fails.
- Google checks the change with `validateOnly: true`; only then the same operation is sent for real,
  once. A timeout, a 5xx, a 499 or an answer without a result is stored as `unsure` and never repeated.
- Budget: only when `campaign_budget.explicitly_shared` is `false`, `reference_count` is not above 1
  and `period` is `DAILY`. The amount must be a multiple of `currency_constant.billable_unit_micros`.
  Another live value than the person saw gives 409. At most double within 24 hours, counted from the
  lowest budget in the log, also after a disconnect and reconnect.
- An excluded term is a negative keyword, exact match unless the person chooses phrase. Broad is not
  offered. It is undone in Google Ads.

Form answers are read live and shown, never stored or passed on. They need the "View ads" and the
"Leads" right on the client.

---

## 9. What Google's docs confirm

Read on 27 Dec 2026, all under `https://developers.google.com/google-ads/api/`. **Nothing here was
tried on a live account yet.**

| Used for | Page |
|----------|------|
| `POST /v24/customers/{id}/googleAds:mutate`, `mutateOperations` | `rest/examples`, `docs/campaigns/search-campaigns/getting-started`, `docs/mutating/bulk-mutate`, `diff-tool/v25/versus-v24/diffs/full/services/google_ads_service` |
| `update`/`updateMask` in REST, snake case inside the mask | `rest/common/mutate`, `rest/examples`, `rest/design/json-mappings` |
| `validateOnly` checks fully and executes nothing; all or nothing without `partialFailure` | `docs/concepts/api-structure`, `docs/mutating/bulk-mutate`, `samples/validate-ad` |
| Pause and turn on | `docs/ads/mutate-ads`, `samples/pause-ad`, `rest/design/resource-names` |
| Negative keywords on a campaign and an ad group | `samples/add-campaign-targeting-criteria`, `docs/campaigns/search-campaigns/getting-started`, `diff-tool/…/resources/ad_group_criterion` |
| Budget fields, shared or not, smallest unit | `fields/v24/campaign_budget`, `docs/campaigns/budgets/create-budgets`, `docs/campaigns/budgets/share-budgets`, `fields/v24/currency_constant`, `docs/common-errors` |
| Which errors leave the outcome open | `docs/best-practices/understand-api-errors`, `docs/best-practices/error-types` |
| Search terms, keywords, age, gender | `docs/query/cookbook`, `docs/reporting/segmentation`, `fields/v24/search_term_view`, `fields/v24/keyword_view`, `docs/reporting/criteria-metrics` |
| Device and hour | `docs/reporting/segmentation`, `fields/v24/campaign`, `fields/v16/campaign` |
| Places and their names | `docs/experiments/pull-geo-data`, `fields/v26/geographic_view`, `fields/v24/geo_target_constant` |
| Conversion value, ROAS, impression share and its edge values | `diff-tool/…/common/metrics`, `fields/v24/campaign`, `fields/v23/campaign` |
| Conversions by action | `docs/conversions/reporting` |
| Recommendations | `docs/recommendations`, `fields/v25/recommendation`, `diff-tool/…/resources/recommendation` |
| Form answers | `fields/v24/lead_form_submission_data`, `rest/reference/rest/v20/LeadFormSubmissionData` |
| Query rules | `docs/query/grammar` |

Not certain until the first live try:

- What Google sends when a limit is reached (`quotaErrorDetails.retryDelay`), and that its day starts at
  midnight in Los Angeles.
- That the campaigns of a day, removed ones included, add up to the total of the account.
- The two JSON names `campaignCriterionOperation` and `adGroupCriterionOperation` follow from the
  documented `campaign_criterion_operation` / `ad_group_criterion_operation` and the camel case rule;
  no REST sample shows them. A wrong name fails at the check, before anything changes.
- `search_impression_share` and `search_rank_lost_impression_share` together with `FROM campaign`: the
  pages list the metrics, but the part that shows them for campaigns could not be read. They are asked
  in a query of their own, so a refusal only leaves those columns empty.
- That Google sends `explicitlyShared: false` and does not leave it out. If it is left out, the budget
  button does not show and the server refuses.

Left out because it is not confirmed or not wanted: spend per conversion action, search terms of
Performance Max (`search_term_view` has none), a check whether a negative keyword is there already,
applying recommendations, creating campaigns, keyword planner.

---

## 10. First live try

Use a **test account** or a paused campaign with a small budget of its own, and look in Google Ads
after each step.

1. Open every tab once and compare spend and conversions with Google Ads for the same dates, also for
   dates with a campaign that is removed now.
2. Pause a campaign, then turn it on again. Look at the **Changes** tab.
3. Raise a budget a little, then lower it again.
4. Try a campaign with a shared budget: there must be no **Budget** button.
5. Exclude a harmless term in one ad group and find it under negative keywords in Google Ads.

Config is covered by `src/modules/social/server/google-ads/google-ads-config.test.ts`.
What is read, saved and counted: `google-ads-sync.test.ts`.
Changes, tables and rights: `google-ads-write.service.test.ts`, `google-ads-report.service.test.ts`,
`src/app/api/social/ads/google/accounts/[id]/google-ads-routes.test.ts`.

See also: `SOCIAL_PENDING.md`, `docs/ops-runbook.md`, `.env.example`.

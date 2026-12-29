# YouTube, Pinterest and LinkedIn setup (Podo Social)

What the owner of each developer app has to do. Platform rules were read on 27 December 2026.
Keys go in the server's environment file only, never in this repo or in a chat.
`{APP_URL}` is the address of Podo Social.

## YouTube

Uses `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, shared with Google Business Profile.

1. In that Google Cloud project, switch on **YouTube Data API v3**.
2. Redirect address: `{APP_URL}/api/social/integrations/callback/youtube`.
3. Consent screen: scopes `youtube.upload` and `youtube.readonly`, home page, privacy page, and the
   domain verified in Search Console. While the screen is in **Testing**, only 100 named people can
   connect and each login ends after 7 days, so publish it and send it for verification. Google asks
   for a short demo video and says it takes up to 10 days.
4. Each channel: verify the phone at youtube.com/verify, or custom thumbnails are refused.

Limits for all clients together: 100 uploads, 100 searches and 10,000 units a day. More needs Google's audit.
Popular videos on the Trends page: docs/TRENDING_REELS.md.

## Pinterest

1. Business account, email confirmed, then an app at developers.pinterest.com. Its name must not
   have "Pinterest" in it.
2. Redirect address: `{APP_URL}/api/social/integrations/callback/pinterest`.
3. A new app has **Trial** access: its pins are only visible to the person who made them. Send one
   test pin, then ask for **Standard** access (My apps > Upgrade) with a demo video and the privacy
   page. Only after that are pins public.

## LinkedIn profile

App with the products **Sign In with LinkedIn using OpenID Connect** and **Share on LinkedIn**.
Redirect address: `{APP_URL}/api/social/integrations/callback/linkedin`. No review.

## LinkedIn Page

A **second** app, because LinkedIn gives **Community Management API** only to an app without other
products.

1. The app belongs to the company's own LinkedIn Page, which a page admin confirms. LinkedIn also
   checks the registered company, a business email and the website.
2. Ask for the Community Management API. The first level (Development) allows 500 requests a day for
   12 months; the next one (Standard) needs a screen recording.
3. Redirect address: `{APP_URL}/api/social/integrations/callback/linkedin-page`.
4. Set `LINKEDIN_PAGE_CLIENT_ID` and `LINKEDIN_PAGE_CLIENT_SECRET`. Until both are set, the channel
   cannot be connected.
5. The person who connects must be an admin or content admin of the page. Page numbers need an admin.

LinkedIn logins last 60 days. Podo Social warns a week ahead; someone then reconnects the channel.

`LINKEDIN_API_VERSION` in `linkedin.provider.base.ts` is `202611`. LinkedIn retires a version after
about a year (`202601` stops on 15 January 2027), so move it on before November 2027.

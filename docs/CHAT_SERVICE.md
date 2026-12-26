# Chat service: one inbox for all clients' Instagram and Facebook chats

Screen: Dashboard > Social > Inbox, tabs **Chats** and **Auto replies**.

## Parts

| Part                                | File (under `src/modules/social/server/inbox/`)                          |
| ----------------------------------- | ------------------------------------------------------------------------ |
| Saving an incoming message, once    | `store-inbound.ts`                                                       |
| Sending through a messaging service | `inbox-channels.ts` (list), `meta-channel.ts` (Instagram, Facebook)      |
| Which rule answers                  | `inbox-auto.match.ts` (no database, no network)                          |
| Checks on an AI answer              | `inbox-auto.guard.ts`                                                    |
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

## Meta's limits

- Direct message: within 24 hours of the person's last message.
- Private message after a comment: one per comment, within 7 days. For Instagram it goes through the linked Facebook Page and needs `pages_messaging`, so connect the Page as well as the Instagram account.
- Customers without a role on our Meta app need Advanced Access (App Review), see `META_APP_REVIEW.md`.
- Replies typed in Messenger itself are only seen when the Page is subscribed to `message_echoes`. That field is not in `PAGE_WEBHOOK_FIELDS` yet.

## WhatsApp from RockitCRM (not built)

WhatsApp chats stay in RockitCRM for now. To show them here later:

1. Write a channel for `whatsapp` that implements `InboxChannel` and calls RockitCRM's API. Its two comment functions can throw "not supported".
2. Register it in `CHANNELS` in `inbox-channels.ts`.
3. Add a signed webhook route for RockitCRM's incoming messages and pass each one to `storeInbound` with `platform: 'whatsapp'` and `kind: 'dm'`.
4. Add `whatsapp` to `INBOX_PLATFORMS`, so rules and filters can use it.

Needed from RockitCRM: an API to send a message, a webhook for new messages, and which number belongs to which client.

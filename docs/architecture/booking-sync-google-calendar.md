# Booking sync: Google Calendar

Google Calendar is the booking provider that sends no bookings. A push channel
on the hiring manager's primary calendar only says that something changed, so
the worker keeps a sync token per connection and reads the changes itself. The
connection, the private link, the secrets doors, the keep-or-drop door, alerts
and tasks are shared with every provider and described in
[booking-sync.md](booking-sync.md).

## Connect

1. The private link page offers Google Calendar only when web holds
   `GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY`, `GOOGLE_CALENDAR_OAUTH_CLIENT_ID` and
   `GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET`. There is no pasted-key path. The
   runtime is built in `apps/web/src/features/booking-sync/booking-runtime.server.ts`.
2. Before consent the page shows what Provena reads, keeps and tells, how to
   disconnect, and guidance to book candidates
   onto the primary calendar and to accept invitations from everyone.
3. `private.begin_booking_oauth` stores the hashed state and the encrypted PKCE
   verifier. The consent URL asks for `calendar.events.owned.readonly`, `openid`
   and `email`, offline access with forced consent, and carries the S256
   challenge. `googleCalendarAuthorizeUrl` builds it in
   `packages/integrations/src/google-calendar/contract.ts`.
4. The cookie `provena_google_calendar_connect` carries the link token for ten
   minutes, scoped to `/connect/google-calendar/callback`. The proxy lets that
   exact path through without a Member session.
5. The callback is `apps/web/src/app/connect/google-calendar/callback/route.ts`.
   A code goes through `private.complete_booking_oauth` like cal.com's. A
   refusal carrying a state closes it through `private.close_booking_oauth`,
   best effort, and returns to the link with `setup=declined`,
   `setup=admin_blocked` or `setup=failed`. A code that came back after its
   state expired, or could not be stored, closes the state the same way and
   returns with `setup=failed`; a reloaded callback whose state was already
   used returns to the link plainly. Google's own error text is never shown.
6. A Workspace admin block can leave the hiring manager on Google's own page.
   For a pending or failed link, `private.load_abandoned_booking_oauth` names
   the provider of the latest sign-in attempt that expired without coming
   back, and the page then shows the admin hint.

Web never calls Google. It redirects to consent and encrypts what comes back.

## Setup and teardown

Setup and teardown run in the shared `setup-calcom-connection-v1` worker.
`createGoogleCalendarFromSender` in
`packages/integrations/src/google-calendar/client.ts` implements the port:

- `obtainTokens` exchanges the code with the verifier and the client secret. It
  refuses a grant without the events scope (`google_calendar_scope_missing`),
  an id token whose audience or issuer is not Provena's client and Google, or a
  response without a refresh token.
- `readProfile` reads the OpenID userinfo. The email counts only when Google
  marks it verified.
- `createSubscription` opens a watch channel with a fresh channel id and uses
  the Provena-generated secret as the channel token. The address is
  `WORKFLOWS_ORIGIN/api/webhooks/google-calendar/<public_id>`. Setup stores the
  channel id, resource id and expiry.
- `checkSubscription` answers `unknown`: Google cannot read a channel back.
- Teardown stops the stored channel, where a 404 counts as stopped, then
  revokes the grant at `oauth2.googleapis.com/revoke` through `revokeTokens`
  with the refresh token, or the access token when there is none. A token
  Google already treats as invalid counts as revoked.

The worker builds the Google runtime in `apps/workflows/src/lib/google-calendar.ts`.
It exists only in a hosted environment with the key, the OAuth pair and the
workflows origin. Its `catchUp` flag is false, so the shared hourly
`reconcile-calcom-bookings-v1` never claims a Google connection.

## Secrets

- `GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY` is Google's own key, read by web and
  workflows. The shared cipher binds `google_calendar` into every envelope.
- The access token, refresh token, PKCE verifier and one-time code are stored
  as envelopes, as for every provider. The channel token is stored as the
  `webhook_secret` envelope.
- Every refresh goes through the token lease doors under
  [booking-sync.md](booking-sync.md#secrets). A token within a minute of
  expiry is refreshed under the lease. Google usually returns no new refresh
  token, and the stored one is kept. `googleCalendarUsableAccessToken` in
  `packages/application/src/booking-sync/google-calendar-sync.ts` holds this
  logic for sync and renewal.

## Pings

`apps/workflows/src/app/api/webhooks/google-calendar/[connectionPublicId]/handler.ts`
handles Google's POST. A ping has no body. `readGoogleCalendarPingHeaders` in
`packages/contracts/src/google-calendar.ts` reads the `x-goog-channel-id`,
`x-goog-channel-token` and `x-goog-resource-state` headers.

1. A malformed public id or header set answers 200.
2. `private.load_google_calendar_channel_token` returns the token envelope of
   the ping's channel when it is the live or the staged channel of a live,
   connected or degraded Google connection. The route decrypts it and compares
   SHA-256 digests of both tokens in constant time.
3. An unknown connection or channel, or a wrong token, answers 200. Google
   retries only a 5xx, so no 4xx is ever sent.
4. A `sync` resource state, which opens a channel, is acknowledged and
   requests nothing.
5. Any other ping calls `private.request_booking_sync`. It answers `unknown`
   unless the channel id is the connection's live or staged channel and the
   connection is live. Otherwise it sets `sync_requested_at` and writes
   `provena/booking.sync.requested.v1` only when no request is already pending.
   The sweep below writes the same row for a connection that is due.
6. A missing key or a database failure answers 503, so Google retries.

While a renewal is pending, pings on both the live channel and the staged one
are accepted, each against its own token, so push never stops for a renewal.

The route logs only the outcome and the status.

## Sync

Every sync answers one `provena/booking.sync.requested.v1` row, from a ping or
from the sweep.

`sweep-google-calendar-syncs-v1`
(`apps/workflows/src/inngest/sweep-google-calendar-syncs.ts`) runs every five
minutes, one run at a time. In one step it calls
`private.request_due_google_calendar_syncs` for up to 50 connections, oldest
sync first. For each one the door sets `sync_requested_at` and writes one
outbox row, and the step returns only the count. A connection is due when it
is live, not retired, not being set up or torn down, holds an access token,
was not claimed in the last ten minutes, and any of these holds:

- it has never synced;
- it reconnected since its last sync;
- an earlier claim lapsed without finishing;
- its own interval of 45 to 74 minutes, derived from a hash of its id, has
  passed;
- a pending request is at least 15 minutes old, because its event was lost or
  its claim was refused.

A newer pending request is never requested again.

`sync-google-calendar-v1` (`apps/workflows/src/inngest/sync-google-calendar.ts`)
runs only on `provena/booking.sync.requested.v1`, debounced 30 seconds per
connection with a five-minute ceiling, one run at a time per connection and
four at a time in all.

- `private.claim_google_calendar_sync` claims that one connection by id for ten
  minutes on the shared catch-up claim columns and clears `sync_requested_at`.
  It claims nothing for a connection claimed in the last ten minutes; the
  pending request then stays for the sweep.
- Each page is one step and returns only the next page token and two flags.
  `syncGoogleCalendarPage` in
  `packages/application/src/booking-sync/google-calendar-sync.ts` re-reads the
  claim, takes a usable token, loads the filter and lists one `events.list`
  page.
- `private.load_google_calendar_sync_filter` returns, while the claim is held,
  the lower-cased valid emails of candidacies introduced or later on the
  Company's Roles, the addresses the connection's stored bookings matched
  whatever their candidacy's stage, and the event ids already stored for the
  connection. A stored booking is therefore cancelled as "candidate removed"
  only when its own address leaves the event.
- Without a sync token the run reads events from 30 days before it started.
  With one it reads changes since that token. Both ask for deletions, because
  Google requires an incremental request to repeat the first sync's
  parameters. A pass that still has more after its 40th page fails with
  `google_calendar_too_many_events`. Such a connection would only fail there
  again, so the sweep and the claim both skip it until it reconnects.
- A 410 on a sync token calls `private.reset_google_calendar_sync_token` and the
  run starts a first sync once. A 410 on a first sync fails it.
- The last page calls `private.finish_booking_sync` with the new sync token. A
  refused credential (a 401, or `invalid_grant` or `admin_policy_enforced` on
  refresh) turns the connection `revoked`; any other 403 is Provena's own
  project or access and settles it `degraded` as `google_calendar_forbidden`.
  A retryable failure is retried three times, and the last attempt settles it
  `degraded` rather than leaving its claim to lapse into the same failure. A
  busy token lease is retried after the lease lapses.

## Which events reach the door

Each `events.list` request carries a field mask, so Google returns only each
event's id, status, start, end, update time, recurrence fields, organizer email
and self flag, attendees' email, self, resource and response status, and
`attendeesOmitted`, plus the page and sync tokens. `maxAttendees` caps the
attendees at 250; past that cap Google returns only the hiring manager's own
attendee and sets `attendeesOmitted`. The response is read up to 8 MB. `googleCalendarEventSchema` in
`packages/integrations/src/google-calendar/contract.ts` then cuts each event to
the same fields. Titles, descriptions, locations, names and conference data
never reach Provena. `projectGoogleCalendarEvent` in
`packages/integrations/src/google-calendar/projection.ts` then decides in
memory:

- A cancelled or deleted event becomes a tombstone.
- A recurring event, an instance of one, or an all-day event is dropped.
- Any other event whose attendees Google omitted never books: a missing
  candidate proves nothing. It becomes a tombstone only when the hiring
  manager's own entry, which Google still returns, is declined; otherwise it
  is dropped. A later acceptance of a still-truncated event does not restore
  the booking.
- Only attendees in the candidate email set are kept. The hiring manager's own
  entry and resources are skipped. An organizer who is a candidate counts.
- `confirmed` is `accepted` and `tentative` is `pending`. The booking is
  `cancelled` when the hiring manager declined or every candidate declined.
- A timed event with no candidate becomes a tombstone, which cancels a stored
  booking whose candidate left the invite.

The sync drops a tombstone or a candidate-less booking before any write unless
its event id is stored. The rest go through `private.apply_meeting_booking`.
For Google that door counts an email match only for a candidacy that first
entered `introduced` before the event starts
(`private.booking_match_respects_introduction`). A Google event carries no
booking reference.

## Channel renewal

`renew-google-calendar-channels-v1`
(`apps/workflows/src/inngest/renew-google-calendar-channels.ts`) runs daily, one
run at a time, with one step per connection.

1. `private.claim_google_calendar_renewals` claims batches of up to 25 live
   connections, again while a batch comes back full and at most eight times,
   whose channel expires within 72 hours, or that hold no channel or no known
   expiry. A seven-day channel is first claimed about day 4, which leaves two
   more daily runs before it expires. The renewal claim uses
   `renewal_claim_token` and `renewal_claimed_at`, separate from the sync
   claim; another run may reclaim the connection ten minutes after it.
2. `private.store_google_calendar_channel` stages the new channel id and token
   envelope in `pending_subscription_id` and `pending_webhook_secret_envelope`
   before the watch call, because Google's first message can arrive before the
   call returns. The live channel keeps its id, token, resource id and expiry.
   It is fenced on the claim token only, so a retry that arrives after the
   claim's ten minutes still stages while nothing has reclaimed the
   connection.
3. The worker opens the watch. If the watch fails,
   `private.discard_google_calendar_channel` clears the staged channel while it
   is still this run's and keeps the claim, best effort, so a retry stages a
   new one; the live channel keeps its pings, and once retries run out the
   claim lapses and the next daily run tries again. A failed renewal also
   goes through `private.flag_google_calendar_channel_at_risk` (see step 6),
   which sets `subscription_lost_at` and degrades the connection, so the
   unhealthy-connection task opens. `private.finish_booking_sync` keeps a
   connection with that mark degraded, so a successful sync does not hide
   it; a successful renewal settle clears the mark and the next sync marks
   the connection connected again. A refused credential is left to the sync,
   which revokes the connection.
4. `private.settle_google_calendar_channel` checks the claim token, even past
   the claim's ten minutes. With the claim and the staged channel still its own
   and no setup or teardown holding a live connection, it swaps the staged
   channel in as the live one with the watched resource id and expiry, and
   returns the channel it replaced. It answers `superseded`, clearing the staged
   channel and releasing the claim, when a setup or teardown holds the
   connection, the connection is no longer live, or the staged channel is no
   longer this one; and `claim_lost` when another renewal holds the claim.
5. After a settle the worker stops the replaced channel. After `superseded` or
   `claim_lost` it stops only the channel it opened, never the live one. A
   failed stop is logged and the channel lapses on its own; its pings request
   nothing.
   When the settle door refuses the watched channel, or the settle call
   throws, the worker discards the staged channel and stops the channel it
   opened only if the discard succeeds under its claim, which shows the
   channel never went live.
6. A connection whose renewal keeps failing settles on the last attempt, and
   the run goes on to the rest of the batch. A permanent failure (a refused
   watch, channel or token refresh) goes to the flag door at once; a
   retryable one (a busy token lease, a token or watch failure a retry may
   fix) only on the last attempt. The door marks the subscription lost only when the failure is
   permanent or a day or less of the live channel is left.

A setup or teardown wins. While one holds the connection, the store door
answers `unavailable` and releases the claim, and a settle answers
`superseded`. A setup that connects, or a teardown that finishes, first clears
the staged channel, its token and the renewal claim in
`private.settle_booking_connection_work`, so the late settle and flag answer
`claim_lost`, the reconnect's channel stays live, and the worker stops only the
channel it opened. A retired row keeps no channel token. A setup that fails for
good leaves the stored credential and the renewal as they were, so that
renewal may still settle. `renewGoogleCalendarChannel` is in
`packages/application/src/booking-sync/google-calendar-renewal.ts`.

## Doors

Web executes the two OAuth doors; the worker executes the rest.

| Door                                           | Purpose                                                                                              |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `private.close_booking_oauth`                  | Closes a refused or late sign-in state so it neither completes nor reads as abandoned.               |
| `private.load_abandoned_booking_oauth`         | The provider of a link's latest sign-in that expired without returning.                              |
| `private.load_google_calendar_channel_token`   | The token envelope of a ping's live or staged channel.                                               |
| `private.request_booking_sync`                 | One pending sync request and outbox row per connection.                                              |
| `private.request_due_google_calendar_syncs`    | Requests a sync, one outbox row each, for up to 100 due connections; returns the count.              |
| `private.claim_google_calendar_sync`           | Claims one connection by id for a sync.                                                              |
| `private.load_google_calendar_sync_filter`     | Candidate emails and stored event ids under the claim.                                               |
| `private.reset_google_calendar_sync_token`     | Forgets a sync token Google refused.                                                                 |
| `private.claim_google_calendar_renewals`       | Claims channels due for renewal.                                                                     |
| `private.store_google_calendar_channel`        | Stages the new channel beside the live one before the watch call.                                    |
| `private.settle_google_calendar_channel`       | Swaps the watched channel in as live and returns the channel it replaced.                            |
| `private.discard_google_calendar_channel`      | Clears the staged channel after a failed watch and keeps the claim for a retry.                      |
| `private.flag_google_calendar_channel_at_risk` | Marks the subscription lost and degrades the connection after a renewal that cannot recover in time. |

`packages/database/src/google-calendar-repository.ts` calls the worker doors.
`packages/database/src/booking-connection-repository.ts` calls the two web
doors.

## Known gaps

- A sweep requests up to 50 connections every five minutes, 600 an hour; beyond
  that many Google connections the hourly backstop falls behind.

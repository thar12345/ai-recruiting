# Booking sync: Calendly

Calendly is a booking provider behind the provider-neutral core in
[booking-sync.md](booking-sync.md). This page covers what is specific to it: how
a hiring manager connects, the worker's calls, the signed webhook, the
projection into the common booking shape, reschedules, the hourly catch-up and
subscription repair, and the check of each Role's link.

## Components

| Layer       | File                                                                           |
| ----------- | ------------------------------------------------------------------------------ |
| Contract    | `packages/contracts/src/calendly-webhooks.ts`                                  |
| Application | `packages/application/src/booking-sync/calendly-catch-up.ts`                   |
| Application | `packages/application/src/booking-sync/calendly-link-ownership.ts`             |
| Adapter     | `packages/integrations/src/calendly/adapter.ts`                                |
| Web         | `apps/web/src/app/connect/calendly/callback/route.ts`                          |
| Workflow    | `apps/workflows/src/app/api/webhooks/calendly/[connectionPublicId]/handler.ts` |
| Schema      | `supabase/migrations/20261211011906_calendly_booking_sync.sql`                 |
| Schema      | `supabase/migrations/20261211021505_calendly_catch_up_repair.sql`              |
| Schema      | `supabase/migrations/20261211021508_calendly_link_ownership.sql`               |

Web imports `./calendly/ingress` (consent URL, PKCE challenge, callback query
schema). The worker imports `./calendly/execution` (adapter, client, signature
check). `scripts/architecture/verify-boundaries.ts` refuses the execution
subpath in web.

## Configuration

| Name                            | Read by           | Purpose                                                   |
| ------------------------------- | ----------------- | --------------------------------------------------------- |
| `CALENDLY_TOKEN_ENCRYPTION_KEY` | web and workflows | Encrypts every stored Calendly secret.                    |
| `CALENDLY_OAUTH_CLIENT_ID`      | web and workflows | Names Provena's Calendly OAuth client in the consent URL. |
| `CALENDLY_OAUTH_CLIENT_SECRET`  | web and workflows | Authenticates the code exchange, refresh and revocation.  |

`packages/config/src/internal/runtime-env.ts` refuses a key that is not 32 bytes
of base64, a client pair that is half set, and a pair without the key. Calendly
connects by OAuth alone, so web offers it and the worker reaches it only when
all three are set. The worker also needs a hosted environment and the workflows
origin, as it does for cal.com.

## Connect

1. The hiring manager picks Calendly on `/connect/calendar/<token>`.
   `private.begin_booking_oauth` stores the state and an encrypted PKCE
   verifier. The consent URL carries the verifier's S256 challenge and the
   scopes `scheduled_events:read`, `webhooks:read`, `webhooks:write` and
   `users:read` (`packages/integrations/src/calendly/oauth.ts`).
2. The cookie `provena_calendly_connect` carries the link token for ten minutes
   and is scoped to `/connect/calendly/callback` alone. The proxy lets that
   exact leaf through without a Member session. Sentry URL scrubbing templates
   any other leaf under `/connect/calendly/` as a token.
3. The callback validates the query with `calendlyOAuthCallbackSchema`, then
   completes through the shared handler
   (`apps/web/src/features/booking-sync/booking-callback.server.ts`) and
   `private.complete_booking_oauth`, which stores the encrypted one-time code.
4. Setup then runs in the worker. A setup that fails with
   `calendly_scope_missing` is explained on the hiring manager's page as a
   permission they left out of the consent; one that fails with
   `calendly_access_refused` as an account Calendly will not let add webhooks.

## Secrets

- Calendly has its own key, so a Calendly envelope never opens under cal.com's
  cipher. It encrypts the access and refresh tokens, the PKCE verifier, the
  one-time code and the webhook signing key.
- The signing key is a fresh secret Provena generates for each connection at
  setup and hands to Calendly when it creates the subscription.
- Calendly's refresh tokens work once. Every refresh takes the token lease and
  stores the rotated pair compare-and-set (see
  [booking-sync.md](booking-sync.md#secrets)). A token's expiry counts from the
  earlier of Calendly's issue time and Provena's clock.

## Setup and teardown

`packages/integrations/src/calendly/client.ts` makes every call. The auth host
takes the client pair as Basic authorization; the API takes the bearer token.

1. Setup exchanges the one-time code with its PKCE verifier. Any credential
   other than an authorization code with a verifier fails setup with
   `calendly_credential_unsupported`.
2. It probes one endpoint per scope: `/users/me`, `/scheduled_events` and
   `/webhook_subscriptions`. A 403 during setup, on these or on the
   subscription calls, fails it without retry: `calendly_scope_missing` when
   Calendly names a missing scope ("Insufficient scope"), otherwise
   `calendly_access_refused`. Neither marks a working connection revoked.
3. It deletes every user-scope subscription of Provena's at
   `WORKFLOWS_ORIGIN/api/webhooks/calendly/<public_id>`, then creates one for
   `invitee.created` and `invitee.canceled` with the signing key. A 409 deletes
   Provena's subscriptions again and retries once. A subscription Calendly
   returns without its creator is deleted and setup fails with
   `calendly_subscription_creator_missing`, because no delivery could be
   checked against it; `settle_booking_connection_work` also refuses a Calendly
   connection without one.
4. The settlement stores the subscription URI as `subscription_id` and its
   creator as `subscription_creator`. It also stores the user's own scheduling
   page from `/users/me` as `provider_scheduling_url` when that is an
   `https://calendly.com/` URL, and nothing otherwise (see
   [Role links](#role-links)).

Calendly refuses a second subscription at the same URL, so a reconnect removes
the live connection's subscription before creating the new one. The adapter
says so with `setupRemovesSubscription`. A reconnect that fails after a delete
of the old subscription succeeded or may have (a timeout, an unreachable host
or a 5xx; the adapter reports it as `subscriptionRemoved`), whose create call
never answered, or an OAuth setup retried after an interruption (its code is
spent and the earlier attempt may have got that far), settles with
`subscriptionAtRisk`. A failure before any delete, or on a delete Calendly
refused, leaves the old subscription in place, so the setup failure settles as
any other: it records its error, and a 401 still marks the connection revoked.
An at-risk failure sets `booking_accounts.subscription_lost_at`, leaves a
connected connection degraded, which raises the `booking_connection_unhealthy`
task, and drops any catch-up claim still held. While the mark is set,
`private.finish_booking_sync` advances the cursor of a catch-up that read
bookings but leaves the connection degraded with its error, so the task stays
open until a successful setup, a teardown, or the next hourly run's
[subscription repair](#subscription-repair) clears it. The repair re-creates
the subscription when Calendly reports it missing; when it reads the stored
subscription active with the stored creator, the run tells
`finish_booking_sync` so (`subscriptionConfirmed`), which clears the mark. A
check refused for rate, or one that cannot match the creator (`unknown`),
leaves it. A reconnect of a degraded connection reads pending while it runs,
as one after a disconnect does, so its failure leaves it pending, and a pending
connection is not repaired: it waits for the hiring manager to reconnect.
cal.com never sets the mark.

Teardown deletes the stored subscription, then calls the adapter's
`revokeTokens`, which revokes the refresh token and then the access token at the
auth host's `/oauth/revoke`. A token Calendly already refuses counts as revoked.
A refusal a retry cannot change (a 403 or another 4xx) still revokes the other
token, then settles as a failure that is not retried: the disconnect finishes
and records `teardown_incomplete`. A 429, 5xx or timeout retries the teardown.
When a refresh rotated the refresh token during teardown, the rotated one is
revoked (`packages/application/src/booking-sync/connection-work.ts`).

## Receiving bookings

`/api/webhooks/calendly/<public_id>` in `apps/workflows` answers in this order:

1. A malformed public id is 401. A body over 256 KiB is 413
   (`apps/workflows/src/lib/bounded-request-body.ts`).
2. `private.load_booking_webhook_target` places the connection. `gone` (a
   disconnected, revoked or retired connection) is 410, which makes Calendly
   delete the subscription. `unknown`, a connection still being set up
   included, is 401. A lookup failure, or a worker without the Calendly key,
   is 503.
3. The signing key is decrypted and `Calendly-Webhook-Signature` is checked
   before anything is parsed: `t` and `v1` once each, HMAC-SHA256 of
   `<t>.<raw body>`, within five minutes of Provena's clock. Any failure is 401.
4. The body is parsed; a body that is not a Calendly envelope is 400. The
   envelope's `created_by` must equal the stored `subscription_creator`,
   otherwise 401. An event Provena did not subscribe to is acknowledged with
   202 and stored nowhere.
5. `projectCalendlyInvitee` builds the common booking shape, or the delivery
   is 400. `private.accept_booking_webhook` stores it in `app.webhook_inbox`,
   deduplicated on the event and the invitee URI, and the route answers 202.
   `process-calcom-inbox-v1` applies it like a cal.com delivery.

## Projection

`projectCalendlyInvitee` (`packages/contracts/src/calendly-webhooks.ts`) reads
only the invitee URI, email and status, the old and new invitee URIs of a
reschedule, `utm_content`, the update time and the scheduled event's times and
event type. Names, answers, notes, locations, hosts and guests are never parsed.

- The uid is the invitee URI. `old_invitee` becomes `previousUid`.
- An active invitee is `accepted`. A cancelled one is `cancelled`, or
  `rescheduled` with `successorUid` set to `new_invitee` when Calendly reports
  the cancellation as a reschedule.
- The invitee's own email is the only attendee. A valid `utm_content` is the
  booking reference.
- A rescheduled cancellation carries no update time, because Calendly can stamp
  it after its successor was created.

## Reschedules

`private.apply_meeting_booking` accepts `successorUid` only on a `rescheduled`
booking. `private.apply_meeting_booking_successor` handles the stored row and
has no grant.

- A row already on the successor uid makes the delivery stale.
- Otherwise the stored original moves onto the successor uid at once as
  `rescheduled`, keeping its time and update time, and records the original as
  its previous uid.
- With nothing stored, the report is dropped and writes nothing. The catch-up
  re-reads every earlier invitee of a chain of reschedules, so storing one
  would leave a second booking behind.

Either delivery order ends on one row. The successor's own `invitee.created`
then finds the row by uid and sets the new time and status, or, when nothing
was stored, is matched as usual and stores the booking.

## Catch-up

The hourly reconcile run (see
[booking-sync.md](booking-sync.md#receiving-bookings)) reaches Calendly through
the adapter's `listChanges` and
`packages/application/src/booking-sync/calendly-catch-up.ts`.

1. The Calendly runtime sets `needsCandidateEmails`, so the sync step reads
   `private.load_booking_sync_context`: the Calendly user URI and up to 1000
   sorted email addresses of the Company's candidacies introduced or later, or
   client approved with a booking reference. The emails stay inside the step
   and are never logged, stored or put in an event.
2. For each email it lists the user's events with that invitee from the earlier
   of the stored cursor and seven days ago, sorted by start time and with no
   status filter, then that invitee on each event. It never asks for an
   unrelated meeting.
3. One `listChanges` call is one bounded unit of work and returns no page
   token. A run makes at most 40 requests once it has moved past the stored
   position, counting the subscription check and repair before it
   (`requestsSpent`: one for the check, one for the profile read and six for a
   create), and stops when Calendly's reported allowance is at five or fewer.
   Without rate-limit headers, as on the free sandbox, it counts those and its
   own requests against the Free plan's 50 a minute and stops at 45, including
   any it spends re-reading pages to reach the stored position.
   On a 429 it waits once per run for a reset no more than 15 seconds away and
   sends the request again; a longer or unknown wait stops it. Calendly's limit
   is per user, so the reserve stays for the hiring manager's other
   integrations.
4. Stopping is never a failure. The run ends as reconciled with what it read,
   so a spent allowance never marks the connection unhealthy. A run whose
   subscription check was refused for rate settles `deferred` instead, whatever
   the catch-up read: it keeps its position but leaves the connection's health
   as it was, so a connection degraded for a dead subscription is not marked
   healthy and its task not closed by an hour that never verified the
   subscription. A run whose check answered judges health as usual, even with
   no candidate to ask about. A 401 marks the
   connection revoked; a 403 is a scope or account refusal and marks it
   degraded with `calendly_scope_missing` or `calendly_access_refused`, so the
   webhook route keeps answering. Any other failure of one candidate's request,
   retryable or not, skips that candidate, keeps the events read before it and
   carries on in the same run; a later run tries it again. The run's result
   counts the candidates skipped (`skippedCandidates`).
   - One candidate failing is about that candidate: a 400 for an address
     Calendly will not filter on, an answer that does not parse, or a request
     that keeps timing out or answering a 5xx. Reconnecting cannot fix any of
     them, so the connection stays healthy.
   - The only failure that marks the connection unhealthy is the same code on
     three candidates in a row, retryable or not, as an outage or a response
     Calendly changed shape for produces. The run then ends degraded with that
     code and stores the position past the third, so the next run moves on,
     while a lasting fault fails the next three as well and keeps it degraded.
     Because a run carries on past the end of the list (step 5), it sees three
     in a row from any starting point once the Company has three candidates.
     One or two failing candidates only ever count as skipped.
5. The call returns where it stopped, `calendly.v1.<email index>.<event offset>`,
   as the next position. `private.finish_booking_sync` stores it as the
   account's `sync_token`, and the next run resumes from it. A run whose
   subscription repair failed still runs the catch-up and stores its position,
   so a failing repair never holds the catch-up on the same candidates. A run
   that reads the last email carries on from the first within the same run,
   trying each candidate at most once. It stops at its budget, on a failure
   that ends it, or back where it began, and stores where it stopped. A stored position past a list that has since
   shrunk starts the list over. The emails are lowercased, deduplicated and
   sorted, so an index names the same address on every run that receives the
   same candidates.
6. The position is numbers only, so it never holds an email.
   `booking_accounts_sync_token_check` admits only that shape for Calendly, and
   a stored position the adapter cannot read is refused as `cursor_invalid`,
   after which the run reads again from the start. Calendly's own page tokens
   are not kept. An event cut short is read again, which the booking door
   absorbs.

## Subscription repair

Calendly disables a subscription after a day of failed deliveries and then
sends nothing. The Calendly runtime sets `repairsSubscription`, so
`packages/application/src/booking-sync/sync.ts` checks the subscription before
the catch-up.

1. The repair runs first, while the minute's allowance is fresh. A catch-up
   that spends its whole budget every run, as a large Company's does over a
   multi-run cycle on Calendly's Free plan, therefore never holds it back. Its
   requests count toward the run's cap and, without headers, the assumed
   allowance, so the catch-up paces on what is left. The sync context names the connection's
   public id, from which the worker builds the callback URL, and the stored
   subscription.
2. `checkSubscription` reads the stored subscription. A deleted or disabled one
   is `missing`, and so is one whose creator differs from the stored creator,
   since every delivery is checked against it. A 403, or a creator either side
   does not name, is `unknown` and left alone. One that reads `active` confirms
   the subscription.
3. For a missing one the worker reads the connected user (`/users/me` only:
   setup's access probe would list one of their meetings), then asks
   `private.booking_sync_claim_is_live` whether its catch-up claim is still held
   and fresh on a connected or degraded, unrevoked, unretired connection with no
   setup or teardown pending, and only then creates a subscription with a new
   signing key, as setup does. A hiring manager who disconnected mid-run, or a
   reconnect that took over, therefore gets no new subscription: the run ends as
   `claim_lost` before creating and never reads with a credential that is being
   replaced or revoked. `private.replace_booking_subscription` stores the new
   subscription's URI, creator and encrypted key under the same predicates.
4. The door answers `claim_lost` for a lost claim, a retired or no longer live
   connection, or one with a setup or teardown pending. The worker then tries
   to delete the subscription it created, so nothing delivers under a key
   Provena did not keep, and reports a failed cleanup in the run's result
   (`subscriptionCleanupsFailed`). A leftover's deliveries fail the signature
   check, and the next re-create at that callback URL deletes it.
5. A refusal for rate (`calendly_rate_limited`, with or without a reset time)
   leaves the repair to the next run. When the subscription was already known
   missing, webhooks are not arriving, so the run still settles `degraded`
   with `calendly_subscription_missing`, keeping the catch-up's position; a
   check that was itself refused for rate settles the run `deferred`, leaving
   the connection's health as it was. Any other failure does not stop the
   catch-up: the run then settles `revoked` for a rejected credential and
   `degraded` otherwise, keeping the position the catch-up reached. A claim
   lost when the re-created subscription is stored ends the run before the
   catch-up. The run's result counts the subscriptions it repaired.

## Role links

Calendly's user subscription reports only the connected user's own events, so
a team, round-robin, one-off or another user's page books meetings Provena
never hears about.

- Setup records the user's own page as `provider_scheduling_url`, and teardown
  clears it.
- `private.load_booking_connections_v2` returns it as the connection's
  `schedulingUrl` and each Role's stored link beside the Role's link tool.
- `calendlyLinkOwnership` (`packages/application/src/booking-sync/calendly-link-ownership.ts`)
  calls a link owned when its path starts, segment by segment and ignoring
  case, with the path of the user's page. A link off calendly.com, or a
  connection with no recorded page, is `unknown`.
- The Company card warns about a Role's Calendly link that is not owned while
  the hiring manager's connection is Calendly
  (`apps/web/src/features/booking-sync/booking-sync-view.ts`). An unknown link
  never warns.

## Known gaps

- The catch-up reads at most the first 1000 sorted candidate emails, so a
  Company with more never has the rest caught up.
- The window start moves with the clock, so an event that leaves the window
  between runs can shift a resumed offset past one event until the next cycle.
- The position names an email by its index in the sorted candidate list. When
  a candidacy leaves or joins that list between runs, a resumed position can
  point at a different email and skip up to its event offset of that email's
  events for the rest of the cycle. Webhooks remain the primary path, and the
  next cycle reads them.
- Creating a subscription deletes every Provena subscription at the callback
  URL, so a reconnect requested in the moment between the repair's live-claim
  check and its create can lose its new subscription. The repair's own
  subscription is then refused and deleted, and the next hourly check finds the
  stored one missing and re-creates it.
- A Calendly connection set up before `provider_scheduling_url` existed has no
  recorded page, so its Roles' links are never checked until it reconnects.

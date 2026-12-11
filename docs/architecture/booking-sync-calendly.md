# Booking sync: Calendly

Calendly is a booking provider behind the provider-neutral core in
[booking-sync.md](booking-sync.md). This page covers what is specific to it: how
a hiring manager connects, the worker's calls, the signed webhook, the
projection into the common booking shape, reschedules and the hourly catch-up.

## Components

| Layer       | File                                                                           |
| ----------- | ------------------------------------------------------------------------------ |
| Contract    | `packages/contracts/src/calendly-webhooks.ts`                                  |
| Application | `packages/application/src/booking-sync/calendly-catch-up.ts`                   |
| Adapter     | `packages/integrations/src/calendly/adapter.ts`                                |
| Web         | `apps/web/src/app/connect/calendly/callback/route.ts`                          |
| Workflow    | `apps/workflows/src/app/api/webhooks/calendly/[connectionPublicId]/handler.ts` |
| Schema      | `supabase/migrations/20261211011906_calendly_booking_sync.sql`                 |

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
   creator as `subscription_creator`.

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
open until a successful setup (or a teardown) clears the mark; the hourly
subscription repair (PRO-829) clears it too when it re-creates the
subscription. A reconnect of a degraded connection reads pending while it runs,
as one after a disconnect does, so its failure leaves it pending. cal.com never
sets the mark.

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
[booking-sync.md](booking-sync.md#receiving-bookings)) reaches Calendly through the adapter's `listChanges` and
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
3. One `listChanges` call makes at most 20 requests once it has progressed and
   returns a page token to continue. When Calendly's reported allowance is at
   five or fewer, or on a 429, it returns what it read with no token, which ends
   the run as reconciled: a spent allowance never marks the connection
   unhealthy, and the reserve stays for the hiring manager's other
   integrations.
   A 401 marks the connection revoked; a 403 is a scope or account refusal and
   marks it degraded with `calendly_scope_missing` or
   `calendly_access_refused`, so the webhook route keeps answering.
4. The page token is `calendly.v1.<email index>.<event offset>`: numbers only,
   so it never holds an email. Calendly's own page tokens are not kept. An
   event cut short is read again, which the booking door absorbs.

## Known gaps

- The catch-up position is not kept between runs. A run ends after five pages
  or when Calendly's allowance runs low, and the next run starts again from the
  first candidate email, so on a small allowance later candidates may not be
  reached.
- `checkSubscription` reports a disabled Calendly subscription as missing, but no
  worker calls it, so a disabled or deleted subscription is not recreated.

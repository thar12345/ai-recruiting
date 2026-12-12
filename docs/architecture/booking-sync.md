# Booking sync

Provena learns when an introduced candidate books a call with the client's hiring
manager by reading that hiring manager's bookings. The database core is
provider-neutral and admits `calcom`, `calendly` and `google_calendar`. So are
the use cases, the web feature and the workers, which reach a provider only
through its adapter (see [Provider port](#provider-port)) and call the neutral
doors under [Doors](#doors). cal.com and Calendly have an adapter, a webhook
route and an OAuth callback; Google Calendar has none. This page covers how a
hiring manager connects, how their secrets are kept, the worker that sets up and
removes Provena's subscription, and how bookings are received and kept, with
cal.com as the worked provider. What is specific to Calendly is in
[booking-sync-calendly.md](booking-sync-calendly.md). The generic outbox is in
doors under [Doors](#doors). cal.com and Google Calendar have adapters, a
webhook route and an OAuth callback; Calendly has none. Google Calendar's ping
route, sync, keep rules and channel renewal are in
[booking-sync-google-calendar.md](booking-sync-google-calendar.md). This page
covers how a hiring manager connects, how their
secrets are kept, the worker that sets up and removes Provena's subscription,
and how bookings are received and kept. The generic outbox is in
[background-jobs.md](background-jobs.md).

## Connections

- One `app.provider_connections` row per hiring manager, Company and provider:
  scope type `company`, scope key `<company_id>:<email>`. The
  `provider_connections_scope_ownership_check` constraint admits that key shape
  for the three booking providers only. Its `public_id` names the connection in
  the webhook URL.
- `app.booking_accounts` holds the detail: `provider`, auth kind (`oauth`, or
  `api_key` for cal.com only), the provider's user id and email, the
  subscription Provena created (`subscription_id`: a cal.com webhook id, a
  Calendly subscription URI or a Google channel id; `subscription_creator` and
  the user's own `provider_scheduling_url` for Calendly;
  `subscription_resource_id`, `subscription_expires_at`, `sync_requested_at`,
  the renewal claim and the staged channel `pending_subscription_id` for
  Google; `subscription_lost_at` while a failed reconnect may have removed it,
  or a Google channel renewal failed for good or close to expiry), the
  catch-up's own position (`sync_token`: Google's sync token or Calendly's
  catch-up position), every secret as an encrypted envelope, a token
  refresh lease, and the durable setup or teardown intent (`work_operation`,
  `work_status`, a claim token and attempt count).
- Composite foreign keys on `(provider_connection_id, provider)` hold the
  account's provider equal to the connection's, and each booking's equal to the
  account's. `private.booking_identifier_is_valid` defines each provider's
  booking uid, subscription and user id shape for both the table checks and the
  doors.
- A Company and hiring manager hold at most one live connection: the unique
  index `booking_accounts_live_key` covers rows with no `retired_at`. A
  disconnect retires the row, and so does a setup that fails for good while the
  connection is not `connected` and holds no access token. A failed row that
  still holds a token stays live, so it can still be seen and disconnected.
  Reconnecting the same provider clears `retired_at`. A retired row keeps its
  bookings.
- `private.request_booking_connection_setup` takes a transaction advisory lock
  on the Company and email, then refuses with `already_connected_other_provider`
  while another provider's connection is live. `private.begin_booking_oauth`
  refuses the same way before it records a state.
- A hiring manager can be invited only while they are the `hiring_manager_email`
  of a live Role of an active Company. If the connected account's email differs,
  the connection is kept and Members see a warning.
- Every read finds a Role's connection by the Role's current
  `hiring_manager_email`. Changing it on the Role overview (see
  [roles-companies-and-brains.md](roles-companies-and-brains.md#roles)) moves
  the Role to that person's connection at once and leaves the old connection in
  place. `private.update_role_hiring_manager` revokes the old address's
  `pending` and `failed` links at the Company in the same transaction, unless
  another live Role there still names it. A link names no provider until it is
  used, so this holds for every provider. A `connecting` link is left to settle
  like the connections the edit leaves in place, and
  `private.request_booking_connection_setup` refuses (`unavailable`) any link
  whose address no live Role at the Company names, so it cannot be restarted if
  that setup fails. The edit locks the Company (no key update) and then the
  Role, the order Member commands use. That waits for the Company lock
  `private.create_booking_connect_invitation` holds while it looks for a live
  Role, so a link cannot be created for an address being replaced;
  `pnpm test:role-hiring-manager-concurrency` proves both orders.

## Provider port

`BookingProviderAdapter` (`packages/application/src/booking-sync/ports.ts`) is
the only place provider calls happen. It obtains and refreshes tokens, reads
the profile, creates, checks and deletes Provena's subscription, optionally
revokes the tokens (`revokeTokens`), lists changed bookings a page at a time,
and projects a provider payload into the common booking shape. Calls take
plaintext tokens the worker decrypted, never touch the database and return
codes, never bodies. A catch-up query carries the provider's own cursor, a
window start and a page token; a provider that refuses the cursor answers
`cursor_invalid`. A provider whose runtime sets `needsCandidateEmails` also
receives its user id and the Company's candidate emails, which the sync step
reads through `private.load_booking_sync_context` and never returns. A
provider whose runtime sets `repairsSubscription` has its subscription checked
before each catch-up and re-created when missing
([booking-sync-calendly.md](booking-sync-calendly.md#subscription-repair)).

- A worker holds one runtime per provider it can reach: the adapter, that
  provider's cipher, its webhook URL and a `catchUp` flag that says whether
  the shared hourly catch-up claims its connections. Setup and teardown
  (`packages/application/src/booking-sync/connection-work.ts`) claim work one
  reachable provider at a time and hand each claim to its own provider. Work
  for a provider the worker cannot reach is never claimed and stays queued.
- `apps/workflows/src/lib/booking-sync.ts` builds the runtimes. The cal.com
  adapter is `createCalcomBookingAdapter` (`packages/integrations/src/calcom/`,
  subpath `./calcom/execution`). It is built only in a hosted environment with
  `CALCOM_TOKEN_ENCRYPTION_KEY` and the workflows origin. The Calendly adapter
  is `createCalendlyBookingAdapter` (`packages/integrations/src/calendly/`,
  subpath `./calendly/execution`), built in a hosted environment with the
  workflows origin, `CALENDLY_TOKEN_ENCRYPTION_KEY` and the Calendly OAuth
  pair. Local and test runs
  `CALCOM_TOKEN_ENCRYPTION_KEY` and the workflows origin. The Google Calendar
  adapter is `createGoogleCalendarFromSender`
  (`packages/integrations/src/google-calendar/`, subpath
  `./google-calendar/execution`). `apps/workflows/src/lib/google-calendar.ts`
  adds it with `catchUp` off. Local and test runs
  claim nothing; browser tests settle work through the same worker doors, and
  unit tests use `FakeBookingProviderAdapter` from `packages/testkit`.

## Private connect link

1. A Member creates a link from the Company page's booking sync card
   (`apps/web/src/features/booking-sync/`). `private.create_booking_connect_invitation`
   stores only the SHA-256 of a 32-byte token in
   `app.booking_connect_invitations`, with a fixed seven-day expiry, and revokes
   that hiring manager's earlier unused links. The link names no provider. The
   Member copies the link and sends it; Provena never posts it.
2. The hiring manager opens `/connect/calendar/<token>`. The proxy lets that
   exact leaf, `/connect/calcom/<token>`, `/connect/calcom/callback` and
   `/connect/calendly/callback` through without a Member session and sets
   `no-store`, `no-referrer` and `noindex`.
   `/connect/google-calendar/callback` through
   without a Member session and sets `no-store`, `no-referrer` and `noindex`.
   The link a Member copies still reads `/connect/calcom/<token>`, which answers
   a 307 to the same token on `/connect/calendar`
   (`apps/web/src/features/booking-sync/legacy-calcom-link.ts`); an earlier web
   build serves that path itself, so a link sent now survives a rollback.
   Sentry URL scrubbing templates the token segment of both
   (`packages/observability/src/url-scrub.ts`).
3. The page offers each provider web is configured for; a provider whose key
   is missing or unreadable is left out
   (`apps/web/src/features/booking-sync/booking-runtime.server.ts`). With
   `CALCOM_OAUTH_CLIENT_ID` and `CALCOM_OAUTH_CLIENT_SECRET` set, cal.com OAuth
   comes first: `private.begin_booking_oauth` stores a hashed state for the
   chosen provider and an encrypted PKCE verifier in `app.oauth_states` (linked
   through `booking_invitation_id`). The cookie `provena_calcom_connect` carries
   the link token across the redirect for ten minutes and is scoped to
   `/connect/calcom/callback` alone. The callback clears it there and at the
   older `/connect/calcom` path, consumes the state once through
   `private.complete_booking_oauth`, which completes a state only for the
   provider it was minted for, stores the encrypted one-time code, and returns
   to `/connect/calendar/<token>`. Without the OAuth pair, cal.com is offered
   only as a pasted API key (`private.submit_calcom_api_key`, the one door that
   keeps a cal.com name). Calendly is OAuth only and is offered only with its
   key and OAuth pair; its callback is `/connect/calendly/callback` (see
   [booking-sync-calendly.md](booking-sync-calendly.md#connect)).
   While a connection is live for the hiring manager, the page offers only that
   provider, to reconnect it, with an informational note naming it. A refusal
   from beginning or completing OAuth, or from the API-key door, is the
   backstop for a provider that went live after the page loaded: it shows the
   `already_connected_other_provider` message, naming the live provider when
   the link reports one.
   keeps a cal.com name). Google Calendar is offered through OAuth alone; see
   [Connect](booking-sync-google-calendar.md#connect).
   While another provider's connection is live for the hiring manager, the
   page says so up front and offers no form for the other providers. A
   refusal from beginning or completing OAuth, or from the API-key door, shows
   the same `already_connected_other_provider` message, naming the live
   provider when the link reports one.
4. Both paths end in `private.request_booking_connection_setup`, which creates or
   reuses the connection, stores the encrypted credential, marks the link
   `connecting` and writes `calcom.connection.setup.requested.v1` in the same
   transaction. The event keeps that name for every provider. The page polls
   stored state until it shows connected or failed.

Web never calls a booking provider. It encrypts what it receives and hands it to
the worker.

## Secrets

- Each provider has its own key, 32 bytes in base64, read by web and
  workflows: `CALCOM_TOKEN_ENCRYPTION_KEY` for cal.com and
  `CALENDLY_TOKEN_ENCRYPTION_KEY` for Calendly.
- Each provider has its own key. cal.com's is `CALCOM_TOKEN_ENCRYPTION_KEY`
  (32 bytes, base64), read by web and workflows. Google Calendar's is
  `GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY`.
  `packages/integrations/src/booking-sync/secret-cipher.ts` encrypts with
  AES-256-GCM and a random nonce, binding
  `provena.<provider>.<purpose>.v1.<key version>` as additional data, so one
  provider's envelope never opens under another's cipher. Web imports it from
  `./booking-sync/ingress` and workflows from `./booking-sync/execution`. An
  envelope is `v1.<key version>.<nonce>.<ciphertext and tag>`; the cipher
  accepts retired keys after the current one so keys can rotate.
- Columns and doors accept only envelope-shaped values
  (`private.calcom_envelope_is_valid`), so a readable key cannot be stored. The
  database and backups hold ciphertext only. A restore without the key leaves
  connections unreadable, and hiring managers reconnect.
- A one-time OAuth code is cleared on settlement whatever the outcome and is
  never retried once an exchange was attempted.
- Three worker doors guard a token refresh. `private.take_booking_token_lease`
  takes the lease of a live connection, or of one being torn down, for 10 to 300
  seconds and answers `busy`
  while another holder's lease runs. `private.store_booking_tokens` saves rotated
  tokens only under the lease and only while the stored refresh envelope still
  equals the one refreshed from (`refresh_changed` otherwise).
  `private.release_booking_token_lease` releases it.
- Every refresh, in a catch-up or a teardown, goes through those doors
  (`packages/application/src/booking-sync/token-lease.ts`). An OAuth token
  within a minute of expiry takes the lease; if the lease returns a token
  another run already refreshed, that token is used. Otherwise the worker
  refreshes, stores the rotated tokens compare-and-set and releases the lease.
  A `busy` lease leaves the catch-up claim to lapse, and the connection is due
  again next run. `private.finish_booking_sync` saves no token.

## Setup and teardown worker

`setup-calcom-connection-v1` (`apps/workflows/src/inngest/setup-booking-connection.ts`)
runs on `calcom.connection.setup.requested.v1` and a five-minute sweep. Its id,
step ids and event keep their cal.com names for every provider.
`private.claim_booking_connection_work` claims one due row of the given
provider with a five-minute lease and returns envelopes only; the step
decrypts with that provider's cipher, calls its adapter outside any
transaction, and settles through `private.settle_booking_connection_work`,
fenced on the claim token.

- Setup obtains tokens (a pasted key is its own token), reads the profile, and
  creates Provena's subscription with a fresh Provena-generated secret. For
  cal.com that is a webhook for `BOOKING_CREATED`, `BOOKING_RESCHEDULED` and
  `BOOKING_CANCELLED`. The URL is
  `WORKFLOWS_ORIGIN/api/webhooks/calcom/<public_id>`. An API-key setup first
  deletes any webhook already at that URL. OAuth setup cannot list webhooks:
  Provena's OAuth client is registered for `BOOKING_READ`, `PROFILE_READ` and
  `WEBHOOK_WRITE` only, and a spent code is never retried. For Google Calendar
  it is a watch channel, and teardown stops it; see
  [Setup and teardown](booking-sync-google-calendar.md#setup-and-teardown).
- A Member disconnect (Company page) or the hiring manager's disconnect (their
  link, while valid) marks the connection `disconnected` and retires it at once,
  through `private.request_booking_teardown`, and queues a teardown that deletes
  the webhook, revokes the tokens when the adapter offers `revokeTokens`, and
  then clears every secret, the subscription detail and the lease, including a
  Google channel a renewal staged and that renewal's claim. The
  revocation uses the connection's current refresh token, so one a refresh
  rotated during the teardown is the one revoked. A setup the worker holds at
  that moment becomes a teardown under the same claim. An API-key teardown deletes every webhook at Provena's URL; an
  OAuth teardown deletes the stored webhook id. After five failed attempts, or at
  once when no access token is held, the secrets are cleared anyway. A catch-up
  that finishes before the teardown completes saves its rotated tokens for the
  teardown to use, and the completed teardown drops the catch-up claim.

## Receiving bookings

1. cal.com posts to `/api/webhooks/calcom/<public_id>` in `apps/workflows`. The
   route reads a bounded body (256 KiB), loads the connection's encrypted
   webhook secret (`private.load_booking_webhook_secret`, connected or degraded
   connections only), decrypts it and checks `x-cal-signature-256`, the
   HMAC-SHA256 of the raw bytes, before it parses anything. A ping or a trigger
   Provena did not subscribe to is acknowledged and stored nowhere.
2. `projectCalcomWebhook` (`packages/contracts/src/calcom-webhooks.ts`) reads
   the trigger and keeps only the uid, the uid it reschedules, status, start
   and end, event type, attendee emails, `metadata.provena_ref` and the update
   time. Names, notes, responses and locations never leave the request. The
   cal.com adapter's `projectPayload` turns that into the common booking shape.
3. `private.accept_booking_webhook` stores the common shape in `app.webhook_inbox`
   with `webhook.process.requested.v1`, deduplicated on trigger, uid and update
   time, and answers 202. It admits the three cal.com triggers and Calendly's
   `invitee.created` and `invitee.canceled`.
4. `process-calcom-inbox-v1` (`apps/workflows/src/inngest/process-booking-inbox.ts`)
   claims the rows of each provider whose deliveries reach the inbox, `calcom`
   and `calendly`, and calls `private.process_booking_webhook`. That door
   applies, finalizes and, unless the booking was kept, redacts the stored
   booking in one transaction. Rows stored by earlier builds hold cal.com's
   own projection instead; the door reads both. Calendly's route, which checks
   a timestamped signature and the subscription's creator, is under
   [booking-sync-calendly.md](booking-sync-calendly.md#receiving-bookings).
5. `reconcile-calcom-bookings-v1` (`apps/workflows/src/inngest/sync-booking-connections.ts`)
   runs hourly, one run at a time. It claims at most ten live connections of
   each provider the worker can reach whose `catchUp` flag is on, which leaves
   Google Calendar out, through `private.claim_booking_sync`, so one provider
   never takes another's turn. The claim skips retired rows and also returns
   the stored `sync_token`.
   `packages/application/src/booking-sync/sync.ts` then refreshes a token close
   to expiry under the lease, reads changes a page at a time (at most five
   pages) from the stored cursor, and replays them through
   `private.apply_meeting_booking`, the door webhooks reach. cal.com has no
   change cursor, so its adapter reads `/v2/bookings` by update time from the
   window start. Calendly's adapter queries one candidate email at a time (see
   [booking-sync-calendly.md](booking-sync-calendly.md#catch-up)). A refused
   provider cursor is dropped and the window read
   again. A rejected credential turns the connection `revoked`; any other
   failure `degraded`. `private.finish_booking_sync` advances the cursor and
   stores the provider's next position as `sync_token`. For a provider
   that checks its subscription (Calendly), a run whose check was refused for
   rate settles `deferred`: it stores the position and leaves the
   connection's status, error code and any open unhealthy task as they were,
   since it never verified the subscription.

## Personal booking links

- Each candidacy gets one `app.candidacy_booking_refs` row when it reaches
  `client_approved` or `introduced` (trigger `candidacies_booking_ref`): 16
  random bytes in unpadded base64url. The reference names nobody.
- `private.candidacy_scheduling_url` turns the Role's link into the candidate's
  own link only while that Role's hiring manager has a live, connected or
  degraded, connection on the same tool, and the link has no query of its own.
  A cal.com link gains `?metadata[provena_ref]=<ref>`; a calendly.com link gains
  `?utm_content=<ref>`. Any other link, a Google Calendar link included, is
  returned unchanged. cal.com stores the value in the booking's `metadata`
  without any event-type setup, and the booker never sees it.
- The Triage thread (`private.load_triage_thread`, read as `roleSchedulingUrl`
  for the intro body) and the reply drafter's input
  (`private.claim_message_draft`, `schedulingUrl`) both carry the personal link.
  Reply grounding compares the scheduling link on origin and path only, so the
  query does not affect it.

## Which bookings are kept

`private.apply_meeting_booking` takes one booking in the common shape (`uid`,
`previousUid`, `status`, `startAt`, `endAt`, `eventTypeRef`, `attendeeEmails`,
`provenaRef`, `providerUpdatedAt`, and `successorUid` on a `rescheduled` booking
only) or a tombstone (`uid` and `status` `cancelled` only, which cancels a stored
uid and is otherwise dropped). `declinedAttendeeEmails` rides along and is not
read yet. A cal.com inbox row from an earlier build names
its event type `eventTypeId`, which `private.process_booking_webhook` passes on as
`eventTypeRef`. The door decides
before any write:

- A booking already stored (by uid, or by the uid it reschedules) is updated: the
  row follows the new uid and records the previous one, takes the new time and
  status, and ignores updates older than the one it holds. The original of a
  rescheduled booking, reported as cancelled, is stale.
- A `rescheduled` booking that names its `successorUid` moves the stored row
  onto the successor uid at once, keeping its time
  (`private.apply_meeting_booking_successor`, see
  [booking-sync-calendly.md](booking-sync-calendly.md#reschedules)).
- A valid reference resolves to its candidacy, from `client_approved` on, only
  on a Role of the connection's own Company. A reference from another Company
  matches nothing, and the attendee email is tried instead.
- Otherwise the attendee emails are matched against email contact methods of
  candidacies introduced or later (`introduced`, `scheduled`, `interviewing`,
  `offer`) on Roles of the connection's own Company. One candidacy is `matched`;
  two or more are `ambiguous` and stored without a candidacy. On a Google
  Calendar connection a candidacy counts only if it first entered `introduced`
  before the event starts (`private.booking_match_respects_introduction`).
- No match is `dropped`: nothing is written to `app.meeting_bookings`, and the
  inbox copy is redacted at once. A Company's Role never matches another
  Company's booking.

A matched or linked booking that is accepted when stored, or becomes accepted on
a later update, moves an `introduced` candidacy to `scheduled` through
`private.schedule_candidacy_from_booking`. It calls `private.transition_candidate`
with actor kind `provider`, the connection as actor, and source `meeting_booking`
with the booking id, so a replay returns the event it already wrote; a move
recorded under the earlier `calcom_booking` source counts as already applied.
This is the only stage a booking can change: a pending booking, a cancellation
or a candidacy at a later stage is recorded on the booking and the stage is left
alone.

`app.meeting_bookings` holds the provider, uid, previous uid, event type
reference, status (`accepted`, `pending`, `cancelled`, `rejected` or
`rescheduled`), start and end, the matched attendee email, the reference when it
made the match, the candidacy, the match method and state, and the cancellation
time. It holds no names, notes or raw payload. A `rescheduled` booking counts as
kept.

## Alerts, tasks and screens

The trigger `meeting_bookings_follow_up` on `app.meeting_bookings` derives
everything that follows from the stored booking, so a webhook, a reconcile
replay and a Member's link all raise the same work once:

- A booking that is `accepted` when it gains a candidacy, or that becomes
  `accepted` later, requests one `booked` alert. Only a stored booking that
  already has the candidacy and turns from any other status to `cancelled`
  requests one `cancelled` alert and opens a `candidate_meeting_cancelled`
  task. A booking first stored as `cancelled` (Google's first sync reads 30
  days back, cancelled events included) or linked to a candidacy after it was
  cancelled is recorded and raises neither, because no meeting was announced.
  A `rescheduled` booking raises neither. A cancellation only flags: the
  candidacy keeps its stage.
- The task closes when its booking is kept again or when the candidacy gains a
  newer kept booking (matched or linked, `accepted`, `pending` or
  `rescheduled`, stored after the cancelled one and starting after its
  cancellation), because Calendly and cal.com
  rebook with a new booking. `private.meeting_booking_was_rebooked` decides
  that, and a cancellation that arrives after such a rebooking raises its
  alert but no task.
- An `ambiguous` booking opens a `booking_ambiguous` task for the Company; the
  task closes when the booking is linked or dismissed.
- The trigger `provider_connections_booking_health` opens a
  `booking_connection_unhealthy` task when a live booking connection of any
  provider turns `revoked` or `degraded`, and closes it on reconnect, disconnect
  or retirement; the task counts as done once the connection is retired.

Tasks are keyed `<type>:<booking or connection id>` and stay unique while open.
Every task row, open or closed, carries the provider-neutral kind. For
`booking_ambiguous` and `booking_connection_unhealthy` only,
`private.slack_task_document` puts the booking's or connection's provider code
in `reason`, null once that row is gone, because the reader of an earlier build
accepts an exact key set. `apps/web/src/features/tasks/tasks-view-model.ts`
reads `reason` as a provider for those two kinds alone and otherwise shows a
sentence that names no provider. The sentences and links live in the Tasks
screen: cancellations open the Role's
Candidates tab, the other two open the Company's booking sync card
(`#booking-sync`). A dismissed task can be restored only while its cause remains
(`private.slack_task_work_is_done`). The Tasks screen loads only while
`SLACK_CLIENT_APPROVAL_ENABLED` is on in the web runtime. It reads through
`private.load_operator_task_page`, which leaves out any task kind it does not
know. `private.load_operator_tasks` remains for builds from before booking sync
and returns only the five task kinds they know.

`app.meeting_booking_alerts` holds one row per booking and kind with identifiers
only, and each row emits `calcom.booking.alert.requested.v1`.
`notify-calcom-booking-v1` passes `SLACK_BOOKING_ALERT_CHANNEL_ID` to the claim
(`private.claim_meeting_booking_alert`). A missing channel, or any channel in
`app.slack_channels` (one Provena shares with a client), is refused inside the
claim before anything is read, and the alert settles `skipped` with
`channel_not_configured` or `client_channel_refused`. Otherwise the claim (lease
two minutes, at most ten attempts) reads the candidate's name, the Role, the
Company and the meeting time, and the worker posts plain text in the Role's time
zone with a link to the Candidates tab. Slack has no idempotency key, so a lost
answer can post twice rather than miss a booking.

On the Company page the booking sync card shows each hiring manager's
connection, marks a `degraded` one as needing attention, and lists ambiguous
bookings with the candidacies any of their matched attendee emails could belong
to (`private.load_ambiguous_meeting_bookings`). `private.load_booking_connections_v2`
returns each hiring manager's live connection, or else the most recently retired
one, with its provider and Calendly scheduling page, and each Role's link with
its link tool from `private.scheduling_link_tool`. The card shows each Role's
link tool and warns when it does not fit the connection: a Google Calendar
connection fits any link, and a Role with no known link tool never warns
(`apps/web/src/features/booking-sync/booking-sync-view.ts`). It also warns when
a Role's Calendly link is not the connected Calendly user's own
([booking-sync-calendly.md](booking-sync-calendly.md#role-links)).
`private.resolve_meeting_booking` either links an
ambiguous booking to one of those candidacies, as the Member, moving an
`introduced` candidacy to `scheduled` the same way a matched booking does, or
dismisses it. A dismissed booking keeps its attendee addresses for 90 days after
the meeting; the hourly reconcile run then clears them
(`private.redact_dismissed_meeting_bookings`). The Role's Candidates tab shows
each candidacy's latest kept meeting, or, when there is none, that it was
cancelled (`private.load_role_meeting_bookings`). The doors write audit actions
`booking.invitation_created`, `booking.connection_disconnected`,
`booking.booking_linked` and `booking.booking_dismissed`; earlier rows keep their
`calcom.*` actions.

## Candidates who have not booked

`raise-unbooked-candidate-tasks-v1` runs hourly and calls
`private.raise_unbooked_candidate_tasks` with the current time and a batch of
100, taking at most five batches per run. One `candidate_not_booked` task is
opened per candidacy (key `candidate_not_booked:<candidacy id>`) when all of
these hold:

- the candidacy is `introduced`, and three or more business days (Monday to
  Friday, counted after the introduction day in the Role's time zone, or the
  Company's when the Role has none) have passed since it got there;
- it has no kept booking: none matched or linked that is still accepted, pending
  or rescheduled;
- the Role's hiring manager has a live, `connected` booking connection of any
  provider at the Company (`private.role_has_connected_booking_provider`).
  Without one, Provena cannot know whether the candidate booked, so no task is
  raised.

A kept booking or a move out of `introduced` closes the task at once (triggers
`meeting_bookings_close_unbooked_task` and `candidacies_close_unbooked_task`).
Each sweep also closes any open task whose cause is gone, including a hiring
manager whose booking connection is no longer connected. A task a Member
dismissed is not raised again for that candidacy while the dismissal stands. An
unknown Role time zone is counted in UTC. The task opens the Role's Candidates
tab. Provena never contacts the candidate on its own.

## Doors

The neutral doors take or return the provider, and the database adapters call
only them and `private.submit_calcom_api_key`. Each cal.com door in the table
remains for an earlier build as a rolling-compatibility wrapper over its
neutral door: it keeps its signature and result keys and sees only cal.com
rows. The alert doors and
invitation creation carry nothing provider-specific and delegate unfiltered. The
OAuth wrappers and `private.submit_calcom_api_key` answer `unavailable` where
the neutral setup answers `already_connected_other_provider`. Web executes the Member and bearer doors;
the worker executes the rest. The token lease doors under [Secrets](#secrets)
have no wrapper, and neither have the worker doors
`private.load_booking_webhook_target` and `private.load_booking_sync_context`
(`supabase/migrations/20261211011906_calendly_booking_sync.sql`), the worker
doors `private.replace_booking_subscription` and
`private.booking_sync_claim_is_live`
(`supabase/migrations/20261211021505_calendly_catch_up_repair.sql`), and the
web door `private.load_booking_connections_v2`
(`supabase/migrations/20261211021508_calendly_link_ownership.sql`).
`private.load_booking_connections` keeps its shape for earlier web builds.
Google Calendar's own doors are listed under
[Doors](booking-sync-google-calendar.md#doors) on its page.

| Neutral door                                          | cal.com wrapper                                      |
| ----------------------------------------------------- | ---------------------------------------------------- |
| `private.create_booking_connect_invitation`           | `private.create_calcom_connect_invitation`           |
| `private.load_booking_connections`                    | `private.load_calcom_connections`                    |
| `private.load_booking_connect_invitation`             | `private.load_calcom_connect_invitation`             |
| `private.begin_booking_oauth`                         | `private.begin_calcom_oauth`                         |
| `private.complete_booking_oauth`                      | `private.complete_calcom_oauth`                      |
| `private.disconnect_booking_connection`               | `private.disconnect_calcom_connection`               |
| `private.disconnect_booking_connection_by_invitation` | `private.disconnect_calcom_connection_by_invitation` |
| `private.load_role_meeting_bookings`                  | `private.load_role_calcom_bookings`                  |
| `private.load_ambiguous_meeting_bookings`             | `private.load_calcom_ambiguous_bookings`             |
| `private.resolve_meeting_booking`                     | `private.resolve_calcom_booking`                     |
| `private.claim_booking_connection_work`               | `private.claim_calcom_connection_work`               |
| `private.settle_booking_connection_work`              | `private.settle_calcom_connection_work`              |
| `private.claim_booking_sync`                          | `private.claim_calcom_reconcile`                     |
| `private.load_booking_sync_claim`                     | `private.load_calcom_reconcile_claim`                |
| `private.finish_booking_sync`                         | `private.finish_calcom_reconcile`                    |
| `private.load_booking_webhook_secret`                 | `private.load_calcom_webhook_secret`                 |
| `private.accept_booking_webhook`                      | `private.accept_calcom_webhook`                      |
| `private.apply_meeting_booking`                       | `private.apply_calcom_booking`                       |
| `private.process_booking_webhook`                     | `private.process_calcom_webhook`                     |
| `private.claim_meeting_booking_alert`                 | `private.claim_calcom_booking_alert`                 |
| `private.settle_meeting_booking_alert`                | `private.settle_calcom_booking_alert`                |
| `private.redact_dismissed_meeting_bookings`           | `private.redact_dismissed_calcom_bookings`           |

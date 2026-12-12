# Booking sync

Provena learns when an introduced candidate books a call with the client's hiring
manager by reading that hiring manager's cal.com bookings. This page covers how a
hiring manager connects cal.com, how their secrets are kept, the worker that sets
up and removes Provena's webhook, and how bookings are received and kept. The generic outbox is in
[background-jobs.md](background-jobs.md).

## Connections

- One `app.provider_connections` row per hiring manager per Company: provider
  `calcom`, scope type `company`, scope key `<company_id>:<email>`. The
  `provider_connections_scope_ownership_check` constraint admits that key shape
  for `calcom` only. Its `public_id` names the connection in the webhook URL.
- `app.calcom_accounts` holds the detail: auth kind (`api_key` or `oauth`), the
  cal.com user id and email, the webhook id, and every secret as an encrypted
  envelope. It also carries the durable setup or teardown intent
  (`work_operation`, `work_status`, a claim token and attempt count).
- A hiring manager can be invited only while they are the `hiring_manager_email`
  of a live Role of an active Company. If the cal.com account's email differs,
  the connection is kept and Members see a warning.
- Every read finds a Role's connection by the Role's current
  `hiring_manager_email`. Changing it on the Role overview (see
  [roles-companies-and-brains.md](roles-companies-and-brains.md#roles)) moves
  the Role to that person's connection at once and leaves the old connection in
  place. The old address's unused connect links at the Company are revoked in
  the same transaction unless another live Role there still names it.

## Private connect link

1. A Member creates a link from the Company page's booking sync card
   (`apps/web/src/features/calcom/`). `private.create_calcom_connect_invitation`
   stores only the SHA-256 of a 32-byte token in
   `app.calcom_connect_invitations`, with a fixed seven-day expiry, and revokes
   that hiring manager's earlier unused links. The Member copies the link and
   sends it; Provena never posts it.
2. The hiring manager opens `/connect/calcom/<token>`. The proxy lets the exact
   leaf and `/connect/calcom/callback` through without a Member session and sets
   `no-store`, `no-referrer` and `noindex`. Sentry URL scrubbing templates the
   token segment (`packages/observability/src/url-scrub.ts`).
3. With `CALCOM_OAUTH_CLIENT_ID` and `CALCOM_OAUTH_CLIENT_SECRET` set, the page
   offers cal.com OAuth first: `private.begin_calcom_oauth` stores a hashed state
   and an encrypted PKCE verifier in `app.oauth_states` (linked through
   `calcom_invitation_id`), and a short-lived path-scoped cookie carries the link
   token across the redirect. The callback consumes the state once through
   `private.complete_calcom_oauth` and stores the encrypted one-time code.
   Without the OAuth pair, the page offers only a pasted API key
   (`private.submit_calcom_api_key`).
4. Both paths end in `private.request_calcom_connection_setup`, which creates or
   reuses the connection, stores the encrypted credential, marks the link
   `connecting` and writes `calcom.connection.setup.requested.v1` in the same
   transaction. The page polls stored state until it shows connected or failed.

Web never calls cal.com. It encrypts what it receives and hands it to the worker.

## Secrets

- `CALCOM_TOKEN_ENCRYPTION_KEY` (32 bytes, base64) is read by web and workflows.
  `packages/integrations/src/calcom/secret-cipher.ts` encrypts with AES-256-GCM
  and a random nonce, binding the secret's purpose and key version as
  additional data. An envelope is `v1.<key version>.<nonce>.<ciphertext and tag>`;
  the cipher accepts retired keys after the current one so keys can rotate.
- Columns and doors accept only envelope-shaped values
  (`private.calcom_envelope_is_valid`), so a readable key cannot be stored. The
  database and backups hold ciphertext only. A restore without the key leaves
  connections unreadable, and hiring managers reconnect.
- A one-time OAuth code is cleared on settlement whatever the outcome and is
  never retried once an exchange was attempted.

## Setup and teardown worker

`setup-calcom-connection-v1` runs on `calcom.connection.setup.requested.v1` and a
five-minute sweep. `private.claim_calcom_connection_work` claims one due row with
a five-minute lease and returns envelopes only; the step decrypts, calls cal.com
outside any transaction, and settles through
`private.settle_calcom_connection_work`, fenced on the claim token.

- Setup validates the API key or exchanges the OAuth code, reads the profile,
  and creates a webhook with a fresh Provena-generated secret for `BOOKING_CREATED`, `BOOKING_RESCHEDULED`
  and `BOOKING_CANCELLED`. The URL is
  `WORKFLOWS_ORIGIN/api/webhooks/calcom/<public_id>`. An API-key setup first
  deletes any webhook already at that URL. OAuth setup cannot list webhooks:
  Provena's OAuth client is registered for `BOOKING_READ`, `PROFILE_READ` and
  `WEBHOOK_WRITE` only, and a spent code is never retried.
- A Member disconnect (Company page) or the hiring manager's disconnect (their
  link, while valid) marks the connection `disconnected` at once and queues a
  teardown that deletes the webhook and then clears every secret. An API-key
  teardown deletes every webhook at Provena's URL; an OAuth teardown deletes
  the stored webhook id. After five
  failed attempts the secrets are cleared anyway.
- The real adapter (`packages/integrations/src/calcom/`, subpath
  `./calcom/execution`) is built only in hosted environments with the key and the
  workflows origin (`apps/workflows/src/lib/calcom.ts`). Local and test runs
  claim nothing; browser tests settle work through the same worker doors, and
  unit tests use `FakeCalcomApi`.

## Receiving bookings

1. cal.com posts to `/api/webhooks/calcom/<public_id>` in `apps/workflows`. The
   route reads a bounded body (256 KiB), loads the connection's encrypted
   webhook secret (`private.load_calcom_webhook_secret`, live connections only),
   decrypts it and checks `x-cal-signature-256`, the HMAC-SHA256 of the raw
   bytes, before it parses anything. A ping or a trigger Provena did not
   subscribe to is acknowledged and stored nowhere.
2. `projectCalcomWebhook` (`packages/contracts/src/calcom-webhooks.ts`) keeps
   only the uid, the uid it reschedules, status, start and end, event type,
   attendee emails, `metadata.provena_ref` and the update time. Names, notes,
   responses and locations never leave the request.
3. `private.accept_calcom_webhook` stores that projection in `app.webhook_inbox`
   with `webhook.process.requested.v1`, deduplicated on trigger, uid and update
   time, and answers 202.
4. `process-calcom-inbox-v1` claims `calcom` rows and calls
   `private.process_calcom_webhook`, which applies, finalizes and, unless the
   booking was kept, redacts the stored projection in one transaction.
5. `reconcile-calcom-bookings-v1` runs hourly. For each live connection it reads
   bookings updated since the connection's cursor (`/v2/bookings`, paged, at
   most five pages) and replays them through the same door. OAuth tokens close to
   expiry are refreshed there and stored again as envelopes. A rejected
   credential turns the connection `revoked`; any other failure `degraded`.

## Personal booking links

- Each candidacy gets one `app.candidacy_booking_refs` row when it reaches
  `client_approved` or `introduced` (trigger `candidacies_booking_ref`): 16
  random bytes in unpadded base64url. The reference names nobody.
- `private.candidacy_scheduling_url` turns the Role's cal.com link into the
  candidate's own link, `<scheduling_url>?metadata[provena_ref]=<ref>`, only
  while that Role's hiring manager has a live cal.com connection at the Company.
  Otherwise, or for a non-cal.com link, the stored link is returned unchanged.
  cal.com stores the value in the booking's `metadata` without any event-type
  setup, and the booker never sees it.
- The Triage thread (`private.load_triage_thread`, read as `roleSchedulingUrl`
  for the intro body) and the reply drafter's input
  (`private.claim_message_draft`, `schedulingUrl`) both carry the personal link.
  Reply grounding compares the scheduling link on origin and path only, so the
  query does not affect it.

## Which bookings are kept

`private.apply_calcom_booking` decides before any write:

- A booking already stored (by uid, or by the uid it reschedules) is updated: the
  row follows the new uid and records the previous one, takes the new time and
  status, and ignores updates older than the one it holds. The original of a
  rescheduled booking, reported as cancelled, is stale.
- A valid reference resolves to its candidacy, from `client_approved` on, only
  on a Role of the connection's own Company. A reference from another Company
  matches nothing, and the attendee email is tried instead.
- Otherwise the attendee emails are matched against email contact methods of
  candidacies introduced or later (`introduced`, `scheduled`, `interviewing`,
  `offer`) on Roles of the connection's own Company. One candidacy is `matched`;
  two or more are `ambiguous` and stored without a candidacy.
- No match is `dropped`: nothing is written to `app.calcom_bookings`, and the
  inbox copy is redacted at once. A Company's Role never matches another
  Company's booking.

An accepted booking that matches a candidacy in `introduced` moves it to
`scheduled` through `private.transition_candidate` with actor kind `provider`, the
connection as actor, and source `calcom_booking` with the booking id, so a replay
returns the event it already wrote. This is the only stage cal.com can change: a
pending booking, a cancellation or a candidacy at a later stage is recorded on the
booking and the stage is left alone.

`app.calcom_bookings` holds the uid, previous uid, event type, status, start and
end, the matched attendee email, the reference when it made the match, the
candidacy, the match method and state, and the cancellation time. It holds no
names, notes or raw payload.

## Alerts, tasks and screens

The trigger `calcom_bookings_follow_up` on `app.calcom_bookings` derives
everything that follows from the stored booking, so a webhook, a reconcile
replay and a Member's link all raise the same work once:

- A booking that is `accepted` when it gains a candidacy, or that becomes
  `accepted` later (a host confirming a pending booking), requests one `booked`
  alert;
  one that turns `cancelled` with a candidacy requests one `cancelled` alert and
  opens a `candidate_meeting_cancelled` task. A cancellation only flags: the
  candidacy keeps its stage. A rebooking closes the task.
- An `ambiguous` booking opens a `calcom_booking_ambiguous` task for the Company;
  the task closes when the booking is linked or dismissed.
- The trigger `provider_connections_calcom_health` opens a
  `calcom_connection_unhealthy` task when a cal.com connection turns `revoked` or
  `degraded`, and closes it on reconnect or disconnect.

Tasks are keyed `<type>:<booking or connection id>` and stay unique while open.
Their sentences and links live in the Tasks screen: cancellations open the Role's
Candidates tab, the other two open the Company's booking sync card
(`#booking-sync`). A dismissed task can be restored only while its cause remains
(`private.slack_task_work_is_done`). The Tasks screen loads only while
`SLACK_CLIENT_APPROVAL_ENABLED` is on in the web runtime.

The Tasks screen reads through `private.load_operator_task_page`, and the
reader leaves out any task kind it does not know, so a newer schema never breaks
an older build's page. `private.load_operator_tasks` remains for builds from
before booking sync and returns only the five task kinds they know.

`app.calcom_booking_alerts` holds one row per booking and kind with identifiers
only, and each row emits `calcom.booking.alert.requested.v1`.
`notify-calcom-booking-v1` passes `SLACK_BOOKING_ALERT_CHANNEL_ID` to the claim.
A missing channel, or any channel in `app.slack_channels` (one Provena shares
with a client), is refused inside the claim before anything is read, and the
alert settles `skipped` with `channel_not_configured` or
`client_channel_refused`. Otherwise the claim (lease two minutes, at most ten
attempts) reads the candidate's name, the Role, the Company and the meeting time,
and the worker posts plain text in the Role's time zone with a link to the
Candidates tab. Slack has no
idempotency key, so a lost answer can post twice rather than miss a booking.

On the Company page the booking sync card shows each hiring manager's
connection, marks a `degraded` one as needing attention, and lists ambiguous
bookings with the candidacies any of their matched attendee emails could belong
to (`private.load_calcom_ambiguous_bookings`). An ambiguous booking keeps every
matched address in `attendee_emails` for this choice. `private.resolve_calcom_booking`
either links the booking to one of those candidacies, as the Member, moving an
`introduced` candidacy to `scheduled` the same way a matched booking does, or
dismisses it. A dismissed booking keeps its attendee addresses for 90 days after
the meeting; the hourly reconcile run then clears them
(`private.redact_dismissed_calcom_bookings`). The Role's Candidates tab shows
each candidacy's latest accepted or pending meeting, or, when there is none, that
it was cancelled
(`private.load_role_calcom_bookings`).

## Candidates who have not booked

`raise-unbooked-candidate-tasks-v1` runs hourly and calls
`private.raise_unbooked_candidate_tasks` with the current time and a batch of
100, taking at most five batches per run. One `candidate_not_booked` task is
opened per candidacy (key `candidate_not_booked:<candidacy id>`) when all of
these hold:

- the candidacy is `introduced`, and three or more business days (Monday to
  Friday, counted after the introduction day in the Role's time zone, or the
  Company's when the Role has none) have passed since it got there;
- it has no kept booking: none matched or linked that is still accepted or
  pending;
- the Role's hiring manager has a `connected` cal.com connection at the Company.
  Without one, Provena cannot know whether the candidate booked, so no task is
  raised.

A kept booking or a move out of `introduced` closes the task at once (triggers
`calcom_bookings_close_unbooked_task` and `candidacies_close_unbooked_task`).
Each sweep also closes any open task whose cause is gone, including a hiring
manager whose cal.com is no longer connected. A task a Member dismissed is not
raised again for that candidacy while the dismissal stands. An unknown Role time
zone is counted in UTC. The task opens the
Role's Candidates tab. Provena never contacts the candidate on its own.

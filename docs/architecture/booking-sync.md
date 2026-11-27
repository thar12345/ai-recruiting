# Booking sync

Provena learns when an introduced candidate books a call with the client's hiring
manager by reading that hiring manager's cal.com bookings. This page covers how a
hiring manager connects cal.com, how their secrets are kept, and the worker that
sets up and removes Provena's webhook. The generic outbox is in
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
  deletes any webhook at Provena's URL for that connection, and creates one with
  a fresh Provena-generated secret for `BOOKING_CREATED`, `BOOKING_RESCHEDULED`
  and `BOOKING_CANCELLED`. The URL is
  `WORKFLOWS_ORIGIN/api/webhooks/calcom/<public_id>`.
- A Member disconnect (Company page) or the hiring manager's disconnect (their
  link, while valid) marks the connection `disconnected` at once and queues a
  teardown that deletes the webhook and then clears every secret. After five
  failed attempts the secrets are cleared anyway.
- The real adapter (`packages/integrations/src/calcom/`, subpath
  `./calcom/execution`) is built only in hosted environments with the key and the
  workflows origin (`apps/workflows/src/lib/calcom.ts`). Local and test runs
  claim nothing; browser tests settle work through the same worker doors, and
  unit tests use `FakeCalcomApi`.

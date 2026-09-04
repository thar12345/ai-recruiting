# Sending infrastructure completion implementation plan

| Field                    | Value                                                                             |
| ------------------------ | --------------------------------------------------------------------------------- |
| Status                   | `Active`                                                                          |
| Owner                    | Tharsihan (Engineer B)                                                            |
| Tracking                 | Linear project "Sending infrastructure (Instantly)", 32 tickets in six milestones |
| Target                   | V1 — PRD §3.4 "Sending infrastructure"                                            |
| Target branch            | `main`                                                                            |
| Verified repository base | `eae383ecb20a49720a7e3ee5a6f4f67bab15b038`                                        |
| Last verified            | `2026-09-03`                                                                      |
| Review cadence           | After each slice merges, and whenever an Instantly observation changes a row      |

## Outcome

A Role's sending domain and its mailboxes are really ordered and provisioned
through Instantly, and the warm-up state the Outreach tab shows is really
Instantly's, so the launch gate blocks on an observed fact rather than on a
value nothing writes.

The setup model, its rules, and its UI already exist and persist. What does not
exist is any path from the durable intent that setup records to a provider that
acts on it. This plan closes exactly that gap and stops there.

### Success measures

- Setting up sending on a Role results in a Google done-for-you domain ordered
  at Instantly and up to three mailboxes provisioned on it, each with slow ramp
  enabled, without a CPL leaving the OS.
- `app.sending_inboxes.warmup_status`, `warmup_health_score`,
  `warmup_started_at`, `safe_to_send_at`, `provider_reported_daily_cap`,
  `health_status` and `last_health_sync_at` are written from Instantly every
  fifteen minutes, so a mailbox created by the product path can reach `ready`.
- `private.launch_campaign`'s warmed-inbox gate opens on observed provider
  state. It stays blocked by the client-review and published-members gates,
  which this plan does not address.
- A CPL can set up with one mailbox on the day the client signs and add the
  second and third later, without a new domain or a new warm-up for the first.
- A retried or duplicated dispatch cannot place a second paid domain order.
- The Outreach tab and the Company register distinguish ordering,
  provisioning, warming, ready, and every failure the provider can produce,
  and the Settings connection card reflects real configuration.

## Current evidence

Six read-only surveys of `eae383ecb20a49720a7e3ee5a6f4f67bab15b038` on
2026-09-02 produced the claims below. Every row names its evidence; nothing in
this section is inferred from a target document.

### What already exists and must not be rebuilt

| Capability                         | Where it lives                                                                                                      | What it guarantees                                                                                                                                              |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| One command sets a Role up         | `private.setup_role_sending` (`supabase/migrations/20260902004107_role_owned_sending.sql:491`)                      | Domain, up to three mailboxes, draft campaign, first version and one outbox row, atomically; replay keyed on the outbox `idempotency_key`                       |
| One live domain per Role           | `sending_domains_one_live_per_role_idx` (partial, `where retired_at is null`), `sending_domains_role_company_check` | A domain belongs to exactly one Role, that Role belongs to the domain's Company, and a Role holds at most one domain it has not retired                         |
| At most three live mailboxes       | `sending_inboxes_domain_limit_check` (deferred constraint trigger)                                                  | A fourth non-retired mailbox cannot be written by any path                                                                                                      |
| Identity belongs to the mailbox    | `sender_display_name`, `signature_text` NOT NULL on `app.sending_inboxes`                                           | Address, name and signature are facts about one person. S4 splits the name into `first_name` and `last_name` because Instantly composes the From name from them |
| A sent identity is frozen          | `sending_inboxes_freeze_sent_identity`                                                                              | A mailbox that has sent cannot be renamed; retire and replace instead                                                                                           |
| Thresholds are data, not constants | `app.sending_policy` — 96 h, health 70, cap 15, `migration-recreated`                                               | Changing any of the three is a migration, not a deploy; operator edits do not survive a restore                                                                 |
| Warm-up gate                       | `evaluateInboxWarmupGate`, `private.inbox_warmup_is_ready`                                                          | Elapsed floor AND health floor, both read from the policy row                                                                                                   |
| Launch is hard-blocked             | `private.launch_campaign` (nine gate codes)                                                                         | Sendable = not retired, warm-up enabled, status not paused/failed/retired, and the gate function true                                                           |
| Archiving keeps the infrastructure | `roles_archive_stops_campaign`                                                                                      | Archiving stops the campaign and keeps domain and mailboxes attached                                                                                            |
| Dispatch policy and ports          | `packages/domain/src/outbox-dispatch.ts`, `packages/application/src/outbox-dispatch.ts`                             | Retry delays, jitter, eight-attempt and 24 h budgets, claim-token finalization, all unit tested against in-memory fakes                                         |
| Provider effect policy and ports   | `packages/domain/src/provider-effect.ts`, `packages/application/src/provider-effects.ts`                            | `executeProviderEffect` claims, performs, reconciles on ambiguity, and never releases a claim that may have executed                                            |
| HTTP execution helpers             | `packages/integrations/src/outreach/execution.ts`                                                                   | `callProviderWithDeadline`, `classifyProviderHttpStatus`, `ProviderCallError` carrying no body, header or URL                                                   |
| Event registry                     | `packages/contracts/src/outbox-events.ts`                                                                           | Strict envelope, five registered `provena/<name>.v1` events, personal-data scan before parse                                                                    |
| Setup UI                           | `setup-sending-dialog.tsx`, `sending-setup-card.tsx`, `launch-card.tsx`                                             | One button does everything; the card is status-only; every mailbox field is labelled for a CPL                                                                  |
| Company register                   | `private.load_company_sending_infrastructure`, `company-sending-register.tsx`                                       | Every domain for a client, the Role it belongs to, and the person each mailbox sends as                                                                         |

The Outreach tab's sequence editor, candidate preview, publish dialog and member
tables are **not** in that list. They are module constants in
`apps/web/src/features/roles/components/outreach-screen.tsx`, owned by a later
slice, and nothing in this plan makes them real.

### What is missing

| Claim                                                                                            | Evidence or reproduction                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Source/path                                                                                                                 | Verified at          |
| ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| Nothing reads `app.outbox_events`                                                                | Only writers are `setup_role_sending` and `create_role_draft_with_company_and_job_description`; no SQL, TypeScript or Inngest reader                                                                                                                                                                                                                                                                                                                                                                                                                                    | `apps/workflows/src/app/api/inngest/route.ts` registers only the canary                                                     | `eae383e`/2026-09-02 |
| No claim, publish or fail function exists                                                        | Zero matches for `claim_outbox_events`, `mark_outbox_published`, `fail_outbox_event` in `supabase/migrations`                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `docs/adr/0005-transactional-outbox-dispatch.md` specifies them                                                             | `eae383e`/2026-09-02 |
| `provena_worker` holds no table privilege anywhere                                               | Baseline default-deny loop; pgTAP 03:223-258 asserts no runtime role holds a table privilege, so the claim path must be a `SECURITY DEFINER` function                                                                                                                                                                                                                                                                                                                                                                                                                   | `supabase/migrations/20260830020852_create_v1_product_schema_baseline.sql:4700-4760`                                        | `eae383e`/2026-09-02 |
| The setup event neither names nor shapes itself like a registered one                            | Setup writes the bare `role_sending.setup_requested` with `{sendingDomainId, companyId, roleId, sendingInboxIds}`; the `.strict()` envelope wants `{candidacyId, causationId, companyId, correlationId, outboxEventId, recordId, roleId, schemaVersion}`. Old local rows may also carry the dropped `sending_domain.order_requested` name                                                                                                                                                                                                                               | `20260902004107_role_owned_sending.sql:550,699`; `packages/contracts/src/outbox-events.ts:26-37`                            | `eae383e`/2026-09-02 |
| `payload_json` is immutable, so legacy rows cannot be migrated in place                          | `outbox_events_intent_immutable` raises `55000` on any update of the intent columns; there is no delete guard                                                                                                                                                                                                                                                                                                                                                                                                                                                           | baseline `:4530-4568`, `:4639-4641`                                                                                         | `eae383e`/2026-09-02 |
| Nothing writes warm-up telemetry, domain status, `failure_code` or provider identifiers          | No live `private.*` function updates `sending_inboxes` or `sending_domains`; only the seed, the e2e fixture and pgTAP write them directly as `provena_migrator`                                                                                                                                                                                                                                                                                                                                                                                                         | `scripts/seed/seed.ts:445-568`; `apps/web/e2e/outreach-fixture.ts:130-240`                                                  | `eae383e`/2026-09-02 |
| No provider port exists for ordering, provisioning or warm-up reads                              | `outreach-ports.ts` declares `OutreachSendPort`, `ReplySyncPort`, `ContactEnrichmentPort` only; `OutreachSendingPort` is the database port                                                                                                                                                                                                                                                                                                                                                                                                                              | `packages/application/src/outreach-ports.ts:131-256`; `outreach-sending.ts:136-151`                                         | `eae383e`/2026-09-02 |
| `OutboxDispatchPort`, `ProviderIdempotencyPort`, `OperatorAlertPort` have no database adapter    | Only in-memory fakes in testkit                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `packages/testkit/src/outbox-fakes.ts`, `provider-fakes.ts`                                                                 | `eae383e`/2026-09-02 |
| No Instantly credential is defined in config                                                     | `INSTANTLY_API_KEY` appears only in the deployment doc; `packages/config/src` and `.env.example` have no `INSTANTLY_*` name                                                                                                                                                                                                                                                                                                                                                                                                                                             | `docs/ENVIRONMENTS_SECRETS_AND_DEPLOYMENT.md:130`                                                                           | `eae383e`/2026-09-02 |
| `packages/integrations` has no zod and no credentialed adapter to copy; the official SDK is beta | The JD adapter is credentialless, GET-only, `node:https`-based, hand-validated; its tests use inline fixtures and import internals because the package's vitest config lacks the `react-server` condition. `@instantlyai/sdk@1.0.0-beta.1` (published 2026-08-27, MIT, zero dependencies, Node 22+) was smoke-tested live on 2026-09-02: it accepts an injected `fetchApi`, forwards a per-call `signal`, throws `ResponseError` carrying the `Response` and `FetchError` wrapping `TimeoutError`, and performs no runtime response validation                          | `packages/integrations/package.json`; `packages/integrations/src/jd-extraction/`; SDK smoke test in the session scratchpad  | `eae383e`/2026-09-02 |
| `apps/workflows` cannot yet host a dispatcher                                                    | No `@provena/application` or `@provena/contracts` dependency, `transpilePackages` lists three packages, and `function_count === 1` is asserted in the route test, the integration script, and five deploy-workflow steps                                                                                                                                                                                                                                                                                                                                                | `apps/workflows/package.json`, `next.config.ts`, `route.test.ts:57`, `scripts/local/verify-workflow-runtime.ts:189`         | `eae383e`/2026-09-02 |
| The UI never reads domain status                                                                 | `domainStatusKey` derives Ordered/Warming/Warmed from inbox rows; `deriveOutreachSetupState` takes only `hasSendingDomain`; the repository drops `health_status`, `last_health_sync_at` and stored `safe_to_send_at`                                                                                                                                                                                                                                                                                                                                                    | `sending-setup-card.tsx:264-273`; `packages/domain/src/outreach-setup.ts:103-108`; `outreach-sending-repository.ts:298-320` | `eae383e`/2026-09-02 |
| The Settings connection card is a static success tile                                            | No loader, no reader of `app.provider_connections`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `apps/web/src/features/settings/components/settings-screen.tsx:35-56`                                                       | `eae383e`/2026-09-02 |
| The Instantly workspace is Hyper Growth with a default card; ordering is entitled and priced     | Probe run 2026-09-02 with a throwaway `all:all` key: `plan-details` returns `plan_name "Hyper Growth"`, `product_id pid_hg_v1`, 25,000 contacts, monthly; `accounts`, `dfy-email-account-orders` and its `accounts` list are empty; a `dfy` simulation for one `.com` and three Google mailboxes is `order_is_valid true` at $15/domain/yr + $5/mailbox/mo, `total_price 30`, `checkout_required null`; a blank `last_name` makes the whole order `invalid_accounts` "Last name is required"; no rate-limit headers, only `x-request-id`; 18 webhook event types listed | `scripts/providers/instantly-observe.ts`; redacted reports held outside Git until S0 commits fixtures                       | `2026-09-02`         |

### Instantly contract, as documented

Source: `https://api.instantly.ai/openapi/api_v2.json` fetched 2026-09-02 and
the help-center articles linked from `docs/INTEGRATION_API_READINESS.md`.
Rows the 2026-09-02 probe confirmed carry **Observed**; the rest stay
**Documented** until S0 commits fixtures.

| Fact                                                                                                                                                                                                                                                                                                              | Consequence for this plan                                                                                                                                                                            |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/v2/dfy-email-account-orders` with `order_type: "dfy"`, `simulation: true` validates and quotes without charging; precondition is an active Outreach entitlement plus a default payment method                                                                                                          | Ordering from inside the OS is on the bought plan. S4 keeps its shape. Simulation is the test double for CI and the preflight for every real order                                                   |
| The order response carries no order ID; `GET /dfy-email-account-orders` rows and `GET /dfy-email-account-orders/accounts` rows are keyed by `domain` and `email`                                                                                                                                                  | Reconciliation and the provider-effect fingerprint key on the domain name and the mailbox addresses, never on a provider order ID                                                                    |
| No idempotency-key header on any endpoint; limits 100/s and 6,000/min per workspace; `domains/check` 30/min; no rate-limit headers                                                                                                                                                                                | S2's store is the only duplicate-order protection. 429 maps to `rate_limited` with no `Retry-After` to read                                                                                          |
| Order errors are enumerated: `unavailable_domains`, `blacklist_domains`, `invalid_domains`, `invalid_accounts`, `payment_failed`, `provider_unavailable`, and five extra-account codes                                                                                                                            | Terminal versus transient is decidable from the enum; `provider_unavailable` retries, everything else is terminal with mapped copy                                                                   |
| Mailbox product 1 = Google (5 per domain, warm-up auto-enabled after setup, "Setup Pending" state, $15/domain/yr + $5/mailbox/mo); 2 = AirMail (hard 20/day, 3-week guidance); pre-warmed = Google only, batches of five on fixed domains                                                                         | Order Google, provider code 1 (decided 2026-09-02). Pre-warmed cannot satisfy V1-OUT-1 or V1-OUT-2 and is ruled out; AirMail stays selectable per Role                                               |
| Each account requires `email_address_prefix`, `first_name`, `last_name`                                                                                                                                                                                                                                           | **Observed:** a blank `last_name` fails the whole order. S4 replaces `sender_display_name` with `first_name` and `last_name`, both required and validated before ordering; the local part stays free |
| Accounts are keyed by email: `GET /accounts/{email}` returns `warmup_status` (0 paused, 1 active, −1 banned, −2 spam-folder-unknown, −3 suspended), `timestamp_warmup_start`, `stat_warmup_score`, `setup_pending`, `status` (1/2/3/−1/−2/−3), `daily_limit`, `enable_slow_ramp`, `warmup.increment`, `signature` | S3's sync keys on `sending_inboxes.email`, so it needs no provider mapping and works for a hand-placed pilot order before S4 lands                                                                   |
| `POST /accounts/warmup-analytics` (≤100 emails) returns per-email `health_score` 0–100 over the trailing window and daily sent/inbox/spam counts                                                                                                                                                                  | Decided 2026-09-02: `warmup_health_score` comes from analytics; `stat_warmup_score` is stored beside it and one is dropped after R1 if they never differ                                             |
| `POST /accounts/warmup/enable` returns a background job; `GET /background-jobs/{id}` reports `pending/in-progress/success/failed`                                                                                                                                                                                 | Enabling warm-up is a polled effect, not a fire-and-forget                                                                                                                                           |
| `PATCH /accounts/{email}` accepts `enable_slow_ramp`, `signature`, `first_name`, `last_name`, `daily_limit`, `warmup.*`                                                                                                                                                                                           | Slow ramp and signature are set explicitly after the account exists; `daily_limit` is never written by Provena (display-only cap decision of 2026-09-01)                                             |
| `GET /workspace-billing/plan-details` returns `subscriptions.outreach.plan_name` and `product_id` (`pid_hg_v1` = Hyper Growth)                                                                                                                                                                                    | **Observed** 2026-09-02: `plan_name "Hyper Growth"`, `product_id pid_hg_v1`, monthly, 25,000 contacts                                                                                                |
| **Observed.** The official `@instantlyai/sdk` exposes `accounts.get/list/update/enableWarmupFor`, `dfyEmailAccountOrders.create/list/listAccounts`, `backgroundJobs.get`, and the generated `WorkspaceBillingApi` method for plan details; a simulated order through it returned the same quote as the raw call   | The adapter uses the SDK as transport and keeps adapter-local zod validation of every response, because the SDK's types are compile-time only. The version is pinned exactly while it is beta        |
| Webhooks are on Hyper Growth and above; subscriptions carry caller-chosen headers; no HMAC, no delivery ID; `webhook-events` retains three days                                                                                                                                                                   | Out of scope here; recorded for the Triage plan                                                                                                                                                      |
| Readiness guidance: two weeks (three for AirMail) and health above 90; Provena's stored policy is 96 h and 70                                                                                                                                                                                                     | Unchanged. The gate is Provena's; Instantly supplies the operands. Both numbers stay in `sending_policy`                                                                                             |

### Known gaps and assumptions

- **First and last name.** Instantly requires both per mailbox, rejects a blank
  last name for the whole order, and composes the From name from them; it has
  no separate display-name field. Decided 2026-09-02: the dialog takes both
  names, `sender_display_name` is replaced by `first_name` and `last_name`, and
  a title such as "Head of Talent" belongs in the signature. The PRD's "Sarah
  at Warp" example is amended to "Sarah Chen" when S4 lands.

## Scope

### In scope

PRD §3.4 "Sending infrastructure" only: V1-OUT-1, V1-OUT-2, V1-OUT-3,
V1-OUT-4, V1-OUT-5, V1-OUT-26, V1-OUT-27.

- Draining the outbox and registering the setup event, because nothing can
  reach a provider otherwise.
- A durable provider-effect store behind the existing `ProviderIdempotencyPort`.
- The Instantly adapter, its credential, and a read-only warm-up sync.
- Validating the whole order at Instantly while the CPL is still in the setup
  dialog: domain availability on field blur, and the full order simulation on
  submit so a bad domain or mailbox name is caught before anything is placed.
- Adding a mailbox to an already ordered domain, up to the ceiling of three.
- Editing a mailbox's first name, last name or signature until it has sent,
  with the change applied at Instantly.
- Ordering a Role's Google done-for-you domain and provisioning up to three
  mailboxes on it, with slow ramp and warm-up set explicitly.
- The Outreach tab, Company register and Settings states that provisioning and
  its failures introduce.

### Non-goals

- **Sending any email.** V1-OUT-20/21 and the send-time enforcement of the
  15/day cap are later; the PRD already states nothing enforces the cap because
  nothing sends.
- Sequence persistence, candidate publication, contact enrichment, and the
  campaign-member gate.
- Reply webhooks, the webhook inbox, `INSTANTLY_WEBHOOK_SECRET`, and Triage
  ingress.
- The web-side `after()` wake of the dispatcher. `apps/web` has no Inngest
  dependency; the one-minute cron is the only leg this plan builds, and the
  wake is recorded as a follow-up in the progress log.
- A cross-Role sending summary on the Roles home, retiring a person's mailbox,
  and CPL notifications when a mailbox becomes ready. All three are noted for
  a later plan once there are enough clients to need them.
- Personal Gmail connection, HeyReach, Crust Data, Slack, and Crunchbase.
- Production provisioning of Vercel, Inngest, Sentry, or the GitHub production
  environment. Only staging exists.

### Constraints

- A provider network call never runs inside a database transaction, and durable
  intent is persisted before any external side effect (ADR 0005).
- Every mailbox is a person, never a function address, and its first name,
  last name and signature freeze once it has sent.
- Supabase SQL migrations are the sole DDL authority. Each migration inserts its
  `app.schema_revisions` row with floor `20260827114317`, bumps
  `MAX_SCHEMA_REVISION` in `packages/database/src/schema-compatibility.ts`, the
  literal in `supabase/tests/01_foundations_structure.test.sql:231`, and the
  inventory in `scripts/database/provision-hosted-database.test.ts`. Worker-
  facing migrations also raise `WORKER_MIN_SCHEMA_REVISION`.
- Worker access is `EXECUTE` on `SECURITY DEFINER` functions in `private`
  granted to `provena_worker` only, never a table grant (pgTAP 03 fails
  otherwise). The revoke list includes `supabase_auth_admin`.
- Events carry versioned, validated, non-sensitive identifiers only. No mailbox
  address, person name or credential enters an event payload, a step input or
  output, a log line, or a fixture.
- `packages/integrations` may not import `@provena/config`, `@provena/database`,
  `@provena/observability` or testkit. The credential, the fetch function, and
  any telemetry sink are constructor arguments injected by the
  `apps/workflows` composition root.
- `INSTANTLY_API_KEY` is a static workflows secret in Vercel via the deploy
  workflows (ADR 0003 forbids copying static secrets into Vault). Adding it is
  the lockstep change listed under S3.
- Any new `app.*` table needs RLS, a default-deny block, a `provena_backup`
  select grant and policy, a sorted entry in
  `infrastructure/backups/production-classification.json`, a Prisma projection,
  and the count/list in pgTAP 03. This plan adds none; it reuses
  `app.idempotency_records`, `app.operator_tasks`, `app.provider_connections`
  and `app.provider_object_mappings`.
- No paid order, real send, or hosted mutation without explicit task-specific
  approval and the relevant runbook.
- Local Supabase, web, workflows and Inngest share fixed ports; database gates
  are serialized on a checkout.

## Sources and decisions

| Question                                    | Authority                                                | Consequence for this plan                                                                                                                                                                                                                                                                                         |
| ------------------------------------------- | -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| How is a domain ordered?                    | PRD V1-OUT-1; Instantly DFY endpoint                     | Through Instantly's done-for-you service, from inside the OS, as Google product code 1. One domain per Role                                                                                                                                                                                                       |
| How many mailboxes, and named how?          | PRD V1-OUT-2; product decision 2026-09-01                | Up to three, each a different named person with a first and last name. The local part is free (`sarah@`, `sarahhr@`); the local-part regex is the only naming rule                                                                                                                                                |
| What governs the daily cap?                 | PRD V1-OUT-5 as amended 2026-09-01                       | Provena's 15 is the send-time ceiling and nothing sends yet. The provider's `daily_limit` is stored beside it and never written                                                                                                                                                                                   |
| When is a mailbox allowed to send?          | PRD V1-OUT-27, V1-OUT-4                                  | Stored policy: elapsed-time floor and health floor, both ours. Hard block, no override                                                                                                                                                                                                                            |
| How does intent reach a provider?           | ADR 0005                                                 | Transactional outbox, claimed by a worker, with retry, idempotency and dead-letter boundaries                                                                                                                                                                                                                     |
| Where does the retry schedule live?         | ADR 0005 versus `packages/domain`                        | The checked code computes the plan in the domain layer and the database enforces it. ADR wording is amended in S1                                                                                                                                                                                                 |
| What may an ambiguous provider call assume? | `packages/application/src/provider-effects.ts`           | Accepted / rejected / ambiguous. An ambiguous order reconciles by listing orders and accounts for the domain, never re-orders                                                                                                                                                                                     |
| Which Instantly plan and product?           | Hyper Growth, purchased 2026-09-02                       | Hyper Growth observed via the API on 2026-09-02 with a default card on file; Google done-for-you mailboxes for the pilot                                                                                                                                                                                          |
| What is the HTTP transport?                 | `@instantlyai/sdk@1.0.0-beta.1`, smoke-tested 2026-09-02 | The SDK is the transport, pinned exactly; `fetchApi` and `signal` are injected so `callProviderWithDeadline` still owns the deadline, and responses are validated with adapter-local zod before use                                                                                                               |
| How does the dialog know a domain is free?  | Product decision 2026-09-02; ADR 0002 credential matrix  | The web app never holds the Instantly key, so it asks the workflows app over an authenticated internal route. Field blur runs the domain check; submit runs the full order simulation, which validates domain and mailbox names together. The route never returns a price, and the worker re-checks at order time |
| Where do provider identifiers live?         | `docs/DATABASE_ARCHITECTURE.md:757`                      | `app.provider_object_mappings` under a global Instantly `provider_connections` row; no new identifier columns                                                                                                                                                                                                     |

## Architecture and contract impact

| Surface                  | Current behavior                                                                                                                                                                                                             | Intended change                                                                                                                                         | Compatibility or failure concern                                                                                         |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Product/domain           | Warm-up gate evaluates stored policy against columns nothing writes                                                                                                                                                          | Unchanged rules; the operands become observed. `OutreachSetupState` gains ordering, provisioning and failed states from domain status                   | The gate starts opening for the first time. Anything assuming it never opens is now wrong                                |
| Data/migrations          | Outbox written, unreadable; provider columns unwritten                                                                                                                                                                       | Worker claim/finalize functions, provider-effect functions over `idempotency_records`, sync and provisioning writers, a global Instantly connection row | Forward-only. Legacy setup rows are deleted deliberately. `daily_cap` is dropped in S3 (decided 2026-09-02)              |
| API/events/serialization | Renamed to `provena/role-sending.setup.requested.v1` with an envelope-shaped payload and a per-event schema; a second event `provena/role-sending.mailbox.requested.v1` carries an added mailbox                             | Renamed to `provena/role-sending.setup.requested.v1` with an envelope-shaped payload and a per-event schema                                             | The replay check in `setup_role_sending`, pgTAP 08, and the e2e `countSetupIntents` helper all name the old string       |
| UI/copy/accessibility    | Domain-status-driven states with real failure copy split into CPL-fixable and Provena-ops; add-mailbox and edit-identity actions on the card; Company register shares the vocabulary; Settings card reads the connection row | Domain-status-driven states with real failure copy; Company register shares the vocabulary; Settings card reads the connection row                      | Failure copy says what a CPL can do, not provider text. Every state keeps icon or text beside colour                     |
| Web → workflows          | One authenticated, read-only internal route for domain availability and order simulation, called server-side from the setup dialog; the price fields are stripped before the response leaves the worker                      | One authenticated, read-only internal route for domain availability, called server-side from the setup dialog                                           | A new shared secret in both apps' config; the route performs no side effect and the worker still re-checks at order time |
| Providers/workflows      | One Inngest canary; no adapter behind any port                                                                                                                                                                               | `dispatch-outbox-v1`, `reconcile-provider-v1`, `provision-role-sending-v1`, and an Instantly adapter behind a new application port                      | Retry and concurrency declared per function. Seven `function_count` assertions move with each function                   |
| Config/security/privacy  | No provider credential defined                                                                                                                                                                                               | Optional `INSTANTLY_API_KEY` in workflows config; absent means adapters are not composed and consumers record `provider_not_configured`                 | Credential never logged. A fixture "connected" label cannot authorize a provider operation                               |
| Operations/observability | No provider call to observe                                                                                                                                                                                                  | Correlation-ID-linked, sanitized dispatch, sync and provisioning logs; dead letters become `operator_tasks`; runbooks name real functions               | Logs carry identifiers, never mailbox contents or credentials                                                            |

### Invariants

- Durable intent is written and committed before any provider call.
- The same intent, dispatched twice, produces at most one paid order.
- Provena's 15/day is the ceiling regardless of what the provider reports, and
  the provider's own figure stays visible rather than being overwritten.
- A mailbox is a person; provisioning never invents a function address and
  never exceeds three.
- A mailbox that has sent cannot change the person it sends as (first name,
  last name or signature), and its provider connection cannot change once
  `app.messages` references it.
- Launch stays hard-blocked while any gate is unmet, including after this plan.
- Stale telemetry never counts as readiness; the gate reads the stored operands
  and the sync leaves them untouched on any failure.

### Failure and degraded behavior

- **Provider unreachable or timed out:** the outcome is ambiguous, never
  assumed failed. An order effect stays claimed for reconciliation and raises an
  operator task; a sync leaves the last observation standing with its timestamp.
- **Order rejected:** terminal. The domain moves to `failed` with a mapped
  `failure_code`; the card names the reason and offers a different domain
  through the S5 retire-and-retry command, without discarding the Role's setup.
- **Credential missing or unconfigured:** the provisioning consumer records the
  terminal `provider_not_configured` failure code; the sync and probe record the
  connection as `disconnected`. Nothing retries forever or dead-letters as an
  unknown event type.
- **Warm-up sync fails or an account is missing at Instantly:** the mailbox row
  is untouched. A never-observed mailbox stays `not_started`.
- **Provider reports an account error** (`status` −1/−2/−3): `health_status`
  records it and `warmup_status` moves to `paused`, so the mailbox is not
  sendable until the next observation clears it.
- **Provider reports a cap below 15:** the lower number governs at send time;
  the disagreement is displayed, never silently corrected.

## Delivery graph

```text
S0 ──► S1 ──► S2 ──► S3 ──► S4 ──► S5
                      │
                      └──► R1 (first real order, an approved act, not a PR)
```

Serial by necessity: every slice needs the dispatch path S1 introduces, and all
of them contend for `supabase/migrations` and the local Supabase instance. R1
is placed as soon as S3 can observe it so the warm-up clock runs while S4 and
S5 are built.

| ID  | Outcome                                                                  | Branch                             | Base branch/PR | Base SHA                                   | Depends on | Owner     | Status  | PR                           |
| --- | ------------------------------------------------------------------------ | ---------------------------------- | -------------- | ------------------------------------------ | ---------- | --------- | ------- | ---------------------------- |
| S0  | The account's plan, entitlements and shapes are observed and recorded    | `docs/instantly-observations`      | `main`         | `eae383ecb20a49720a7e3ee5a6f4f67bab15b038` | `N/A`      | Tharsihan | Done    | #181                         |
| S1  | The outbox is drained and the setup event is registered                  | `feat/generalize-outbox-dispatch*` | `main`         | `6563280`                                  | `N/A`      | Tharsihan | Done    | #182–#190                    |
| S2  | A retried dispatch cannot place a second paid order                      | `feat/provider-effect-store*`      | `S1`           | `5400496`                                  | `S1`       | Tharsihan | Done    | #194, #195                   |
| S3  | Warm-up state on the card is Instantly's, not a fixture's                | `feat/instantly-warmup-sync*`      | `S2`           | `77cc685`                                  | `S0, S2`   | Tharsihan | Active  | #198, #199, #201, #202       |
| R1  | One pilot Role's domain is really ordered and warming                    | `N/A` (operational act)            | `N/A`          | `N/A`                                      | `S3`       | Tharsihan | Planned | `N/A`                        |
| S4  | Setting up sending really orders a domain and its mailboxes              | `feat/instantly-provisioning*`     | `S3`           | `f03a2e7`                                  | `S3`       | Tharsihan | Done    | #204, #208                   |
| S5  | The card, the register and Settings tell the truth, including on failure | `feat/sending-*`                   | `S4`           | `5e8133e`                                  | `S4`       | Tharsihan | Active  | #206, #205, #209, #212, #214 |

### Stack rules

- A stacked pull request targets its immediate predecessor, not `main`.
- Record each slice's exact base SHA when its branch is cut; the plan-level base
  dates current-state claims only.
- S1 and S2 need no Instantly account and are the whole critical path out of
  today's dead end. S0 runs in parallel with them.
- S3 is the first slice that can fail for a reason outside the repository. Do
  not begin it until S0 has recorded the plan, the payment-method state, and a
  sanitized account fixture.
- S4 is the only slice with a paid, irreversible side effect. Build and test it
  against simulation; R1 is a separate, approved, recorded act.

## Concurrency and conflict map

| Path or resource                                | Writers/users    | Conflict or side effect                                                   | Coordination rule                                                                                        | Owner     |
| ----------------------------------------------- | ---------------- | ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | --------- |
| `supabase/migrations`                           | `S1, S2, S3, S4` | Revision head, the suite 01 literal, the hosted-provisioning inventory    | One migration in flight at a time; rebase and re-run `check:foundation`                                  | Tharsihan |
| `packages/database/src/schema-compatibility.ts` | `S1, S2, S3, S4` | `MAX` and `WORKER_MIN` must equal the newest migration                    | Re-derive after every rebase; `pnpm lint:schema-compatibility` catches a stale head                      | Tharsihan |
| `apps/workflows` function registry              | `S1, S3, S4`     | `function_count` asserted in seven places                                 | Each slice updates the route test, `verify-workflow-runtime.ts`, and both deploy workflows in one commit | Tharsihan |
| `packages/contracts/src/outbox-events.ts`       | `S1`             | Registry is a shared catalogue other slices will extend                   | S1 owns it for this plan                                                                                 | Tharsihan |
| Local Supabase, ports 3000/3001/8288/54322      | all              | `check:foundation` resets data; e2e fixtures leave owned rows             | Serialize; do not run two database gates concurrently in one checkout                                    | Tharsihan |
| Instantly workspace, its API key and its card   | `S0, S3, R1, S4` | Two probes interfere; an order costs money; rate limits are per workspace | One probe at a time; a paid order needs recorded owner approval; CI never holds the key                  | Tharsihan |
| Shivam's A-slices (`roles`, Role overview)      | `S5`             | The Role overview's warmed-inbox checklist operand                        | S5 publishes the sendable projection; wiring the overview is Shivam's, not this plan's                   | Both      |

### Handoff contract

- A slice reports: its merged SHA, which gates ran, the migration revision head
  it left behind, and any provider identifier shape it observed.
- S0 hands S3 a sanitized account fixture and the observed plan name.
- S3 hands S4 the observed provisioning sequence of a real account (R1) and
  the observed relationship between `stat_warmup_score` and analytics health.
- Local Supabase is left running but reset; no branch leaves a dev server or a
  claimed outbox row behind.

## Slice details

### S0 — The account's plan, entitlements and shapes are observed and recorded

**Outcome:** `docs/INTEGRATION_API_READINESS.md` carries `Observed` evidence
for the Instantly rows this plan depends on, and a sanitized fixture set exists
for S3 and S4 contract tests.

**Base branch/PR:** `main` · **Base SHA:** `eae383ecb20a49720a7e3ee5a6f4f67bab15b038` · **Depends on:** `N/A`

**Owned paths and resources:**

- `docs/INTEGRATION_API_READINESS.md` — the Instantly section's evidence labels.
- `docs/plans/engineer-b-provider-spike-decisions.md` — P1 and P3 move to Done
  or are superseded by this slice.
- A scoped Instantly API key held only in the owner's shell and, later, the
  staging GitHub environment. It never enters a file in the repository.

**Behavior and boundaries:**

- Read-only against the workspace except for one simulated order. Calls, in
  order: `GET /workspace-billing/plan-details`; `GET /api-keys` to confirm the
  key's scopes; `GET /accounts` (expected empty); `POST
/dfy-email-account-orders/domains/check` for one candidate domain; `POST
/dfy-email-account-orders` with `simulation: true`, `order_type: "dfy"`,
  `email_provider: 1`, and three named accounts (the `--blank-last-name` flag
  reproduces the observed rejection);
  `POST /accounts/warmup-analytics` for a non-existent email to record the
  empty shape.
- Every response is redacted to shape before it is saved: no payment-method
  digits, no names, no email addresses outside `example.invalid`.
- Records the plan `product_id`, whether `checkout_required` is false (a
  default payment method exists), the quoted price, and every enum value seen.

**Acceptance criteria:**

- [ ] The readiness doc's Instantly rows for plan, DFY ordering, simulation,
      account fields, warm-up analytics and background jobs read `Observed`.
- [ ] A sanitized simulation response and account/analytics fixture are
      committed under the adapter's test directory for S3 and S4.
- [ ] The `last_name` rule and the health-score sources are recorded under
      **Open decisions** with their observed evidence.
- [ ] No response body with a real name or address is in Git.

**Validation:** Prettier on touched docs, `git diff --check`, link check.

**Risk, rollout, rollback:** Risk — a real order placed by mistake. Mitigation:
the simulation call is the only `POST` to the order endpoint and carries
`simulation: true` in a reviewed script; the owner runs it interactively.

---

### S1 — The outbox is drained and the setup event is registered

**Outcome:** A row written by `setup_role_sending` is claimed by a scheduled
worker, validated against the registry, sent to Inngest with the outbox UUID as
the event ID, and finalized, instead of sitting unread forever.

**Base branch/PR:** `main` · **Base SHA:** `eae383ecb20a49720a7e3ee5a6f4f67bab15b038` · **Depends on:** `N/A`

**Owned paths and resources:**

- `supabase/migrations/<ts>_drain_the_outbox.sql` and `supabase/tests/16_outbox_dispatch.test.sql`.
- `packages/contracts/src/outbox-events.ts` and its exact-list test.
- `packages/application/src/outbox-dispatch.ts` — `markPublished` loses
  `externalEventId`.
- `packages/database/src/outbox-dispatch-repository.ts` and
  `operator-tasks-repository.ts` — the first worker-runtime adapters.
- `apps/workflows/src/inngest/dispatch-outbox.ts` and the registry route.
- `docs/adr/0005-transactional-outbox-dispatch.md`, `docs/INNGEST_AND_INTEGRATION_CONTRACTS.md`.

**Behavior and boundaries:**

- **The event.** `setup_role_sending` writes
  `provena/role-sending.setup.requested.v1` with the envelope
  `{schemaVersion: 1, correlationId, causationId: null, outboxEventId: <own id>,
companyId, roleId, candidacyId: null, recordId: <sendingDomainId>}`. The
  mailbox IDs are not in the payload; the consumer loads them by domain. The
  per-event schema extends the envelope the way
  `companyBrainGenerationRequestedEnvelopeSchema` does, pinning `companyId`,
  `roleId` and `outboxEventId` as required and the rest as `null`. The replay
  check at `20260902004107_role_owned_sending.sql:550` names the new string.
- **Legacy rows.** `payload_json` and `event_type` are immutable by trigger and
  there is no delete guard. The migration deletes rows whose `event_type` is
  `role_sending.setup_requested` or `sending_domain.order_requested` and says
  why in a comment. No production row exists; local and CI rows are disposable.
- **Claim path.** Amended 2026-09-02: the A2 Role Brain slices (PRs #178,
  #179) landed `private.claim_outbox_events`, `mark_outbox_published`,
  `fail_outbox_event` and `raise_operator_alert`, worker-only but hard-locked
  to the two role-brain event names. S1 therefore re-issues the three with
  `create or replace` and identical signatures, replacing the literal
  comparisons with validation of the caller-supplied list, and adds a general
  `raise_operator_task`. The shapes below describe the intended behaviour;
  the merged signatures (five-argument claim with `dispatchable_event_types`,
  publish with `p_external_event_id` and `p_now`, fail with `p_now` and
  `p_reason`) are kept as they are:
  - `claim_outbox_events(p_batch_size int, p_lease_seconds int, p_worker_id text, p_claim_token uuid)`
    — `FOR UPDATE SKIP LOCKED` over `status in ('pending','processing')`,
    `available_at <= now`, lease null or expired; sets `processing`, the claim
    columns, and returns the `ClaimedOutboxEvent` columns.
  - `mark_outbox_published(p_id uuid, p_claim_token uuid)` — refuses terminal
    rows, a token mismatch, or an expired lease; sets `succeeded`,
    `published_at`, clears the claim. Returns `finalized` or `claim_lost`.
  - `fail_outbox_event(p_id uuid, p_claim_token uuid, p_error_code text, p_decision text, p_attempt_count int, p_available_at timestamptz)`
    — same guards; `retry` sets `pending`, `attempt_count`,
    `last_attempt_at`, `available_at`; `dead_letter` sets `dead_lettered`,
    clears the claim, and inserts an `app.operator_tasks` row of type
    `provider_failure` with `dedupe_key = 'outbox_event:<id>'` under the
    existing partial unique index. The retry plan is computed by
    `planOutboxFailure` in the domain layer, as the checked code and fakes
    already do; ADR 0005's "database-owned delays" wording is amended to
    "domain-computed, database-enforced" in the same change.
- **Inngest.** `dispatch-outbox-v1` with triggers
  `[{event: "provena/outbox.scan.requested.v1"}, {cron: "*/1 * * * *"}]`,
  `concurrency: 1`, `retries: 8`, recovery lane. Each run opens a `worker`
  database handle, calls `dispatchOutboxBatch` in a loop until a batch returns
  empty or a 200-second budget is spent, and closes the handle in `finally`.
  The publisher is `inngest.send` with `id = outboxEventId`.
- **Registry.** Registering the event and publishing it is enough for S1. No
  consumer listens yet; Inngest accepts an event with no subscriber. S4 adds
  the consumer. The `provider_not_configured` outcome therefore belongs to S4,
  not here.
- `apps/workflows` gains `@provena/application` and `@provena/contracts`
  dependencies and `transpilePackages` entries. `function_count` moves to 2 in
  `route.test.ts`, `verify-workflow-runtime.ts`, and both deploy workflows,
  and the staging function-list assertion names both functions.
- `WORKER_MIN_SCHEMA_REVISION` and `MAX_SCHEMA_REVISION` move to this
  migration. The Prisma projection is unchanged: no column is added.

**Acceptance criteria:**

- [ ] A setup writes a row; the scan function claims, publishes and finalizes it.
- [ ] An unregistered event type dead-letters with an operator task rather than crashing the worker.
- [ ] A second worker cannot claim a leased row (pgTAP, two sessions via `dblink` or sequential claim tokens).
- [ ] A lease that expires becomes claimable again, and the stale token cannot finalize.
- [ ] `provena_web` still cannot read or write the outbox directly; `provena_worker` holds no table privilege.
- [ ] Legacy rows are gone after the migration and the e2e `countSetupIntents` helper counts the new name.
- [ ] The Company Brain event already in the registry drains under the same path without a consumer.

**Validation:** `pnpm db:test`, `pnpm check`, `pnpm check:foundation`,
`pnpm test:e2e` (`outreach-sending.spec.ts` counts intents).

**Documentation and observability:** ADR 0005 amended; the Inngest doc's
status line and registry table updated; README and AGENTS.md boundary
paragraphs state the outbox drains. Dispatch logs carry `correlation_id`,
`outbox_event_id`, `event_name`, `outcome` and nothing else.

**Risk, rollout, rollback:** Risk — a wrong grant widens worker access; pgTAP
asserts the exact privilege set. Rollback — disable the schedule in Inngest;
rows accumulate unread, which is today's behavior.

---

### S2 — A retried dispatch cannot place a second paid order

**Outcome:** A durable store stands behind `ProviderIdempotencyPort`, so a
retry, a redeploy, or an ambiguous timeout cannot buy the same domain twice.

**Base branch/PR:** `S1` · **Depends on:** `S1`

**Owned paths and resources:**

- `supabase/migrations/<ts>_provider_effect_store.sql` and `supabase/tests/17_provider_effects.test.sql`.
- `packages/database/src/provider-effect-repository.ts`.
- `packages/testkit/test/provider-effects.test.ts` — re-run against the database adapter.

**Behavior and boundaries:**

- No new table. `app.idempotency_records` already has `(scope, idempotency_key)`
  unique, `request_hash`, `status in (processing, completed, failed)`,
  `response_json`, `started_at`, `completed_at`, `expires_at`, and the Create
  Role command already uses it with `on conflict do nothing` as the lock.
  Provider effects map onto it as: scope `provider_effect:instantly`, key
  `v1|<effect>|<subject uuid>`, `request_hash` = fingerprint, `started_at` =
  lease anchor, lease = `started_at + lease_seconds`, `expires_at` = 30-day
  retention, `response_json` = `{state: "completed", externalId, resourceType}`,
  `{state: "failed", errorCode}`, or `{state: "ambiguous", reasonCode,
observedAt}` while a claim is held for reconciliation, so an operator can
  find stuck effects with one query rather than inferring them from a held
  lease. `resource_type`/`resource_id` stay null because Instantly identifiers
  are not UUIDs. A dedicated provider-effects table with a per-effect attempt
  count is deferred to the sending plan, where effect volume justifies it; the
  port hides the storage so that move will not touch the adapter.
- Four worker-only functions: `claim_provider_effect(...)` returning
  `claimed | in_flight | expired_claim | completed | failed_permanently |
fingerprint_conflict` plus the stored external ID or error code;
  `complete_provider_effect`, `fail_provider_effect`, `release_provider_effect`
  (delete). `expired_claim` takes the lease over by resetting `started_at`.
- The effect identity helper currently derives the key from an outbox event
  ID. S3's configure effect is keyed by a mailbox ID, so the helper's
  `outboxEventId` parameter is generalized to `subjectId` (still a UUID).
- Release is legal only after a definite rejection or a reconciliation proving
  absence, exactly as the port documents.

**Acceptance criteria:**

- [ ] Two concurrent claims of one key produce one `claimed` and one `in_flight` (pgTAP).
- [ ] An ambiguous outcome is recoverable: the second attempt observes `expired_claim` after the lease and reconciles before performing.
- [ ] A released claim can be legitimately retried; a completed claim replays its external ID.
- [ ] A different fingerprint under the same key returns `fingerprint_conflict`.
- [ ] An ambiguous outcome is visible as `state: "ambiguous"` in `response_json` and a pgTAP query lists it.
- [ ] The testkit `executeProviderEffect` suite passes against the database adapter with a real local database.

**Validation:** `pnpm db:test`, `pnpm check`, `pnpm check:foundation`.

**Risk, rollout, rollback:** Risk — the whole point is a paid duplicate; the
concurrency test is the acceptance evidence, not a nicety.

---

### S3 — Warm-up state on the card is Instantly's, not a fixture's

**Outcome:** A scheduled sync writes real warm-up status, health score, start
time, provider cap, health status and projected safe-to-send date, so a mailbox
created by the product path can reach `ready` and the launch gate's
warmed-inbox condition can open. The same run ensures a newly provisioned
mailbox has slow ramp, signature and warm-up set explicitly.

**Base branch/PR:** `S2` · **Depends on:** `S0, S2`

**Owned paths and resources:**

- `packages/config` — `INSTANTLY_API_KEY` as an **optional** workflows secret
  (`optionalStringSchema`, conditional spread, `rejectPlaceholder` in hosted
  environments). The lockstep list: `WORKFLOWS_RUNTIME_ENVIRONMENT_NAMES`,
  `workflowsSchema`, `WorkflowsConfig`, `parseWorkflowsEnv` input and output,
  the single `process.env` read in `workflows.ts`, `test/fixtures.ts`,
  `src/test.ts`, `test/workflows.test.ts` key list, the hosted-web rejection
  test, `apps/workflows/.../route.test.ts` mock, `scripts/local/environment.ts`,
  `.env.example`, the deployment doc's two tables, and the `--env` lists in
  both deploy workflows.
- `packages/application/src/sending-infrastructure-port.ts` — the new port,
  exported from the index.
- `packages/integrations/src/outreach/instantly/` — `index.ts` (`server-only`),
  `client.ts` (constructs the SDK `Instantly` client from an injected key and
  `fetchApi`, passes each call's deadline as `signal`, and maps `ResponseError`
  through `classifyProviderHttpStatus` and `FetchError`/`TimeoutError` to
  `ambiguous` inside `callProviderWithDeadline`), `schemas.ts` (adapter-local
  zod over every SDK response; zod is added to the package), `accounts.ts`,
  `orders.ts`, `telemetry.ts`; exported as `./outreach/instantly`; tests
  inject a fake `fetchApi` and use the fixtures from S0.
- `packages/integrations/package.json` — `@instantlyai/sdk` pinned to
  `1.0.0-beta.1` (no caret) and `zod`.
- `packages/testkit/src/sending-infrastructure-fakes.ts`.
- `apps/workflows/src/app/api/internal/sending-orders/route.ts` — `POST`,
  authenticated by a constant-time comparison against `INTERNAL_SERVICE_TOKEN`,
  with two modes. `{mode: "domain", domainName}` calls
  `checkDomainAvailability` and, when taken, `suggestSimilarDomains`; returns
  `available`, `taken` with up to five `.com`/`.org` alternatives,
  `restricted`, or `unverified`. `{mode: "simulate", domainName, mailboxes[]}`
  calls `simulateDomainOrder` and returns `valid`, or `invalid` with the mapped
  reasons per mailbox (`last_name_required`, `invalid_prefix`, and so on) and
  per domain, or `unverified`. Every price field is stripped in the worker;
  the web app never sees a dollar figure. Never logs the domain or a name.
- `packages/config` — `INTERNAL_SERVICE_TOKEN` as a required secret in **both**
  the web-server and workflows lists (the same lockstep as the API key, plus
  the CI build's must-be-absent list for the web app).
- `supabase/migrations/<ts>_instantly_warmup_sync.sql` and `supabase/tests/18_instantly_warmup_sync.test.sql`.
- `apps/workflows/src/inngest/reconcile-provider.ts`.

**Behavior and boundaries:**

- **The port.** `SendingInfrastructurePort` with `probe`,
  `checkDomainAvailability`, `simulateDomainOrder`, `placeDomainOrder`,
  `listOrderedAccounts`, `readMailboxes(emails)`, `readWarmupAnalytics(emails)`,
  `configureMailbox(email, {slowRamp, signature, firstName, lastName})`,
  `enableWarmup(emails)`, `readBackgroundJob(id)`. Every method takes a
  `ProviderCallContext` and returns a `ProviderCallOutcome`-shaped result;
  none throws past `ProviderCallError`. A schema parse failure throws
  `ProviderCallError` with `invalid_request`, so it is `rejected`, not
  `ambiguous`.
- **The connection row.** The migration seeds one `app.provider_connections`
  row: provider `instantly`, scope `global`, `scope_key 'global'`,
  `credential_secret_ref null`, `config_json '{}'`, `capabilities_json '{}'`,
  status `pending`. The sync's probe moves it to `connected`, `degraded` or
  `disconnected` with `last_health_check_at` and `last_error_code`. That row
  is what the Settings card reads in S5.
- **The sync.** `reconcile-provider-v1` with triggers
  `[{event: "provena/provider.reconcile.requested.v1"}, {cron: "*/15 * * * *"}]`,
  `concurrency: 1`, `retries: 8`, integration lane. Steps: `probe`; list
  candidate mailboxes through `private.list_sending_inboxes_for_provider_sync()`
  (non-retired, domain non-retired, up to 100 per batch); `readMailboxes` by
  email; `readWarmupAnalytics`; write each observation through
  `private.record_sending_inbox_observation(...)`. The sync keys on email, so
  it needs no provider mapping and observes a hand-placed pilot order.
- **The write function** maps provider values to Provena's columns in one
  place: `setup_pending` true keeps the domain `provisioning`; `warmup_status`
  1 → `warming`, then `ready` when `inbox_warmup_is_ready` is true; 0 →
  `paused`; −1/−3 → `failed`; −2 → `warming` with `health_status
'spam_folder_unknown'`; account `status` −1/−2/−3 → `paused` with
  `health_status 'connection_error' | 'soft_bounce_error' | 'sending_error'`;
  `timestamp_warmup_start` → `warmup_started_at`; analytics `health_score` →
  `warmup_health_score`, and the analytics `sent` and `landed_inbox` totals
  beside it in two new nullable columns, `warmup_sent_count` and
  `warmup_inbox_count`, so a score can be read against its sample size when
  the threshold is reviewed; `daily_limit` → `provider_reported_daily_cap`;
  `enable_slow_ramp` → `slow_ramp_enabled`; `safe_to_send_at =
inbox_safe_to_send_at(started, policy hours)`; `last_health_sync_at`,
  `updated_at`. The domain moves to `warming` on the first warming mailbox and
  `ready` on the first ready one. Every write satisfies
  `sending_inboxes_warmup_clock_check`.
- **Identity follows the row.** Each observation compares Instantly's
  `first_name`, `last_name` and `signature` with the stored columns. When they
  differ and the mailbox has not sent (no `app.messages` row references it),
  the run patches Instantly to match the row through the same configure
  effect, keyed by mailbox ID plus a hash of the identity. That is how an edit
  made in S5 reaches the provider without a second event type.
- **Configure once.** When an observation shows `setup_pending` false and the
  mailbox has no `provider_mapping_id`, the run executes the provider effect
  `instantly_mailbox_configure` keyed by the mailbox ID: `configureMailbox`
  with slow ramp true, the stored signature, and the names; then
  `enableWarmup` and poll the job to `success`; then
  `private.record_sending_inbox_provisioned(...)` writes the
  `provider_object_mappings` row (`object_type 'email_account'`,
  `external_id = email`) and sets `provider_connection_id` and
  `provider_mapping_id`. Idempotent under S2.
- **Cap columns.** `daily_cap` is dropped; nothing writes it, the 2026-09-01
  decision makes the cap display-only, and the database doc expects the pair
  to collapse. The loader, repository allow-sets, Prisma projection and pgTAP
  11 move together. Decided 2026-09-02.
- **Without a key** the composition root does not construct the adapter; the
  function records `provider_not_configured` on the connection row and ends
  without touching mailboxes. Local development and CI run this way.

**Acceptance criteria:**

- [ ] A mailbox with no provider record stays `not_started` rather than erroring.
- [ ] Observed status and health write through and drive the existing gate; pgTAP proves a `warming` mailbox flips to `ready` when the operands cross both floors.
- [ ] A provider timeout is ambiguous and retried by Inngest; no row changes.
- [ ] Contract tests cover success, empty, rate-limited, timeout, unauthorized and malformed responses against S0's fixtures, and `assertNoPersonalData` passes on every log projection.
- [ ] The configure effect runs once per mailbox across a retried run.
- [ ] `pnpm lint:environment` passes with the new names; hosted web rejects the API key.
- [ ] The internal route refuses a missing or wrong token, returns `unverified` without a key, never includes a price field, and its contract tests cover available, taken-with-suggestions, restricted, simulate-valid, simulate-invalid per reason, rate-limited and timeout.
- [ ] An identity edited in the database before first send is patched at Instantly on the next sync, once; an edit after first send is refused by the freeze rule and never reaches the provider.
- [ ] No fixture "connected" label can authorize a sync.

**Validation:** adapter contract tests, `pnpm db:test`, `pnpm check`,
`pnpm check:foundation`, `pnpm test:e2e`.

**Risk, rollout, rollback:** Risk — the SDK is beta and its concise method
names may change before 1.0; the exact pin and the adapter-local schemas
confine a rename to `client.ts`. Rollback — remove the key from the staging
environment; the function records `provider_not_configured` and touches
nothing.

**Documentation:** readiness doc gains `Observed` evidence for the warm-up
rows once R1 is watched; the deployment doc's tables; AGENTS.md and README
boundary paragraphs; the provider-credential runbook names the function and
the rotation path.

**Handoff:** the observed provisioning sequence of the R1 mailboxes, which S4
needs to map `setup_pending` and account status correctly.

---

### R1 — One pilot Role's domain is really ordered and warming

**Outcome:** A real Google done-for-you domain and its mailboxes exist for one
pilot Role, and S3's sync is observing them.

**Depends on:** `S3` merged and enabled in staging or locally with the key.

**Behavior and boundaries:**

- An operational act, not a pull request. The owner sets the pilot Role up in
  the OS first, so the domain name and local parts exist, then places the
  order in the Instantly dashboard (or through a reviewed one-shot script with
  `simulation: false`) with the same domain and local parts.
- Approval and scope are recorded in this plan's progress log before the
  order, per the spike plan's rule. The quote from a fresh simulation is
  recorded beside it.
- From the next sync run the mailboxes move from `not_started` to `warming`
  and the observed series starts. Bounce and complaint signals are watched
  from the first send, which is outside this plan.

**Acceptance criteria:**

- [ ] Approval, scope, quoted price and domain recorded in the progress log.
- [ ] Within one sync interval of setup completing, the pilot mailboxes show a
      warm-up start time and a health score on the Outreach tab.

---

### S4 — Setting up sending really orders a domain and its mailboxes

**Outcome:** Confirming Setup Sending results in a Google done-for-you domain
ordered at Instantly and up to three named-person mailboxes on it, with the
provider identifiers stored as they arrive.

**Base branch/PR:** `S3` · **Depends on:** `S3`

**Owned paths and resources:**

- `supabase/migrations/<ts>_instantly_provisioning.sql` and `supabase/tests/19_instantly_provisioning.test.sql`
  — also replaces `sending_inboxes.sender_display_name` with `first_name` and
  `last_name` (NOT NULL, non-blank, ≤ 60 each), moves
  `sending_inboxes_freeze_sent_identity` onto the two new columns plus
  `signature_text`, and changes `setup_role_sending` to take `firstName` and
  `lastName` per mailbox. pgTAP 08 and 11, the seed, the e2e fixture, the
  Prisma projection, and the domain `sending-identity` helpers move with it.
- `apps/web/src/features/outreach/components/setup-sending-dialog.tsx` — the
  mailbox row gains first-name and last-name fields; the display-name field
  goes. Copy keys in `apps/web/messages/en.json` follow.
- `packages/domain/src/sending-identity.ts` — `defaultSendingIdentity`
  proposes first and last name from the hiring manager's name; the local part
  proposal is unchanged.
- `apps/workflows/src/inngest/provision-role-sending.ts`.
- `packages/application/src/provision-role-sending.ts` — the use case.
- `private.add_role_sending_mailbox(p_actor_member_id, p_actor_auth_user_id, p_role_id, p_local_part, p_first_name, p_last_name, p_signature_text, p_idempotency_key, p_correlation_id)`
  — web-callable; refuses unless the Role's domain is `provisioning`,
  `warming` or `ready`; inserts the mailbox as `not_started` (the deferred
  three-mailbox trigger still guards the ceiling) and one outbox row
  `provena/role-sending.mailbox.requested.v1` with `recordId` = the mailbox
  ID; replay keyed on the outbox `idempotency_key` like setup. Registered in
  `packages/contracts` with its own envelope schema.

**Behavior and boundaries:**

- `provision-role-sending-v1` is triggered by
  `provena/role-sending.setup.requested.v1`, `concurrency: 1` keyed on
  `roleId`, `retries: 8`, interactive lane. Ordering happens here, never in
  the server action.
- Steps: load the intent through `private.load_role_sending_intent(domain_id)`
  (worker-only; returns domain name, mailbox local parts, first and last
  names, signatures); if the adapter is absent, write `failure_code
'provider_not_configured'` and end; `checkDomainAvailability` then
  `simulateDomainOrder`; an invalid simulation writes the mapped terminal
  code (`domain_unavailable`, `domain_restricted`, `mailbox_invalid`,
  `payment_failed`) and status `failed`; `provider_unavailable`, rate limits
  and timeouts retry. Then `executeProviderEffect` for
  `instantly_dfy_order` keyed by the outbox event ID, whose `perform` places
  the order with `simulation: false` and whose `reconcile` lists orders and
  ordered accounts for the domain name. Accepted → `private.record_sending_domain_ordered(...)`
  writes status `provisioning`, `provisioning_started_at`, the
  `provider_object_mappings` row for the domain (`object_type 'dfy_domain'`,
  `external_id = domain name`), and `provider_connection_id` on the domain and
  its mailboxes. Ambiguous → the effect stays claimed and an operator task is
  raised; the S3 sync will still observe accounts that did arrive.
- The three-mailbox ceiling is enforced by the intent loader (it reads the
  rows that already passed the constraint trigger) and asserted against a
  provider that would accept five.
- **Adding a mailbox** is the same consumer with `order_type:
"extra_accounts"`: triggered by the mailbox event, keyed on `roleId` for
  concurrency, it simulates then places an extra-accounts order for the
  existing domain with the one new account, through a provider effect keyed by
  the outbox event. Accepted → the mailbox stays `not_started` with
  `provider_connection_id` set; the S3 sync observes it appear, configures it,
  and moves it to `warming`. The domain's status does not change. A rejected
  extra-accounts order marks only that mailbox `failed` with a mapped reason.
- Names: `first_name` and `last_name` are sent as stored. The dialog and the
  setup function refuse a blank either, so the observed `invalid_accounts`
  rejection cannot happen from the product path. The From name a candidate
  sees is "First Last"; a title belongs in the signature.
- Simulation is the CI double: contract tests drive the use case with S0's
  sanitized responses; no test calls the live endpoint.

**Acceptance criteria:**

- [ ] A simulated-valid, then accepted, order records the mappings and moves the domain to `provisioning`.
- [ ] Each terminal order error maps to a distinct `failure_code` and status `failed`.
- [ ] A duplicate dispatch of the same event places one order (S2 store).
- [ ] An ambiguous order reconciles: if the domain appears in the order list the effect completes; if not it releases and retries.
- [ ] The three-mailbox ceiling holds against a provider fixture that accepts five.
- [ ] Setup with a blank first or last name is refused in the dialog and by `setup_role_sending`; the freeze rule blocks renaming either on a mailbox that has sent.
- [ ] Adding a mailbox to a warming domain places one extra-accounts order, leaves the domain and the other mailboxes untouched, and a fourth is refused before any provider call.
- [ ] The consumer never logs a mailbox address, a name, or the key.

**Validation:** contract tests, `pnpm db:test`, `pnpm check`,
`pnpm check:foundation`, `pnpm test:e2e`.

**Risk, rollout, rollback:** Risk — this is the paid, irreversible slice; it
merges behind simulation and is enabled for real orders by configuring the key
in staging. Rollback — pause the function in Inngest; already-ordered domains
are not un-orderable and must be reconciled by hand.

---

### S5 — The card, the register and Settings tell the truth, including on failure

**Outcome:** The Outreach tab and the Company register show ordering,
provisioning, warming, ready and every provider failure; a CPL can retire a
refused domain and set up again; the Settings connection card reflects the
stored connection row rather than a fixture label.

**Base branch/PR:** `S4` · **Depends on:** `S4`

**Owned paths and resources:**

- `packages/domain/src/outreach-setup.ts` — `OutreachSetupInput` gains domain
  status and failure code; `OutreachSetupState` gains `ordering`,
  `provisioning`, `order_failed`; `outreachSetupStates` and the exhaustive
  `placeholderStateFor` switch move with it.
- `packages/application/src/outreach-sending.ts` — `SendingDomainSnapshot`
  gains `failureCode`, `provisioningStartedAt`; `SendingInboxSnapshot` gains
  `healthStatus`, `lastHealthSyncAt`, `providerReportedDailyCap`.
- `packages/database/src/outreach-sending-repository.ts` and the two loader
  functions — stop dropping the columns.
- `supabase/migrations/<ts>_sending_card_commands.sql` —
  `private.retire_role_sending(...)` for the web role: retires the domain and
  its mailboxes (`retired_at`) so `setup_role_sending` accepts a new domain
  name; refused for a domain whose mailbox has sent. The same migration
  replaces `sending_domains_one_per_role_key` (`unique (role_id)`, no retired
  filter) with a partial unique index on `role_id where retired_at is null`;
  without it the second setup fails on the constraint rather than in the
  function. And
  `private.update_sending_inbox_identity(...)`: changes first name, last name
  or signature on a mailbox that has not sent; the existing freeze trigger
  refuses it afterwards. The S3 sync carries the change to Instantly.
- `apps/web/src/features/outreach/`, `apps/web/src/features/companies/company-sending-register.tsx`,
  `apps/web/src/features/settings/`, `apps/web/messages/en.json`.
- `apps/web/e2e/outreach-fixture.ts` — new fixture states.

**Behavior and boundaries:**

- New states are derived from stored rows, not from client guesswork. The
  summary badge reads domain status first: `requested` → Ordering,
  `provisioning` → Provisioning, `failed` → the failure copy, then the inbox
  derivation for warming/warmed. A `last_health_sync_at` older than two
  intervals renders "last checked" beside the health value, not a different
  state.
- The setup dialog validates through S3's internal route at two moments and
  never per keystroke (the provider allows 30 domain checks a minute). On
  leaving the domain field: the domain check, so the static "Unclaimed" badge
  becomes checking, available, taken with up to five suggested alternatives
  the CPL can pick, or restricted. On submit: the full order simulation, so a
  bad mailbox name is reported against its row before anything is placed. No
  price is shown. When the route answers `unverified` the CPL may still
  submit and sees that the order will be confirmed when placed (decided
  2026-09-02).
- The card gains two actions. "Add mailbox" opens a one-mailbox form and
  calls `add_role_sending_mailbox`; it is hidden at three live mailboxes and
  while the domain is `requested` or `failed`. "Edit" on a mailbox row opens
  first name, last name and signature and calls
  `update_sending_inbox_identity`; it is hidden once the mailbox has sent,
  with a one-line explanation of why.
- The collapsed card line carries the next actionable fact, not the order
  date: "Ordering", "Provisioning", "Warming · first mailbox ready {date}",
  "Ready · {n} mailboxes · {capacity} a day", or "Needs attention · {reason}".
- Failures are split by who can act. CPL-fixable (`domain_unavailable`,
  `domain_restricted`, `mailbox_invalid`) name the fix and offer it inline:
  "Choose a different domain" runs `retire_role_sending` and reopens the setup
  dialog with the same mailboxes prefilled; a bad mailbox name offers Edit.
  Provena-ops (`payment_failed`, `provider_not_configured`, provider
  unreachable beyond retry) show "Provena has been notified" with no action,
  because the dead-letter path already raised an operator task.
- Failure copy never surfaces raw provider text.
- The Company register uses the same vocabulary as the tab and renders the
  domain status it already loads; its binary Warmed/Warming badge is replaced.
- The Settings card reads the global Instantly `provider_connections` row
  through a new web-role loader and renders `pending`, `connected`, `degraded`,
  `disconnected` with the last check time, plus a count of mailboxes by
  warm-up state across all Roles (warming, ready, paused, failed) from the
  same loader. It cannot claim a connection the row does not record, and the
  web app never reads the workflows credential.
- Every state keeps keyboard operation, focus visibility, contrast, an icon or
  text beside colour, `role="status"`/`"alert"` on alerts, and is legible at
  390px. Copy comes from `apps/web/messages/en.json`; the two dead feedback
  keys are wired or removed.
- Terminology and stale copy. "Mailbox" everywhere; "inbox" leaves the
  catalogue. The no-domain description stops saying a domain is shared by
  every campaign at the Company. The live launch state reads "Sending from
  {n} mailboxes, up to {capacity} a day". The launch reasons stop saying "the
  campaign's inbox". The Company page description stops saying "one warmed
  inbox per active campaign". The domain field description stops saying the
  registrar is only checked at the provider.

**Acceptance criteria:**

- [ ] Ordering, provisioning, order-failed, warming, ready and live each render distinctly on the tab and the register.
- [ ] No state is distinguished by colour alone.
- [ ] The dialog shows checking, available, taken with alternatives, restricted and unverified on the domain field; a submit-time simulation failure is shown against the offending mailbox row; no price appears anywhere; no check fires per keystroke.
- [ ] Add mailbox appears only below three live mailboxes on an ordered domain and results in a `not_started` row plus one outbox event; Edit appears only on an unsent mailbox and its change is visible on the card immediately.
- [ ] CPL-fixable and Provena-ops failures render with different affordances, and the ops set renders no action button.
- [ ] The collapsed line reads the next actionable fact in every state.
- [ ] A refused domain can be retired and a new one set up without losing the mailbox drafts; a sent mailbox's domain cannot be retired.
- [ ] The Settings card renders `pending` with no key and `connected` after a probe, from the stored row, and its mailbox counts match the rows.
- [ ] Axe reports no violations in the new states at 390px and desktop.

**Validation:** `pnpm check`, `pnpm test:e2e` at relevant viewports,
`pnpm db:test` for the retire command.

**Documentation:** boundary paragraphs in AGENTS.md and README state that
sending provisioning is live, what the Settings card reads, and what remains
fixture-backed.

## Rollout and recovery

| Phase               | Entry condition                                  | Action                                                      | Evidence                                             | Abort/rollback condition                                    |
| ------------------- | ------------------------------------------------ | ----------------------------------------------------------- | ---------------------------------------------------- | ----------------------------------------------------------- |
| Observation         | Key created with read + order-create scopes      | Run the S0 script interactively; commit sanitized fixtures  | Readiness rows read `Observed`                       | Any response containing personal data; redact before commit |
| Drain enabled       | S1 merged, gates green                           | Deploy; the cron runs locally and in staging                | Existing rows finalize; `operator_tasks` empty       | Dead-letter growth; pause the function in Inngest           |
| Effect store live   | S2 merged                                        | Nothing to enable; verified by pgTAP and the testkit suite  | Concurrency test green                               | `N/A`                                                       |
| Read-only sync      | S3 merged; key in the staging GitHub environment | Deploy staging; watch the first `reconcile-provider-v1` run | Connection row `connected`; no mailbox rows touched  | Repeated ambiguous outcomes; pause the function             |
| First real order    | Simulation clean; owner approval recorded        | Place one order for one pilot Role (R1)                     | Domain and mailboxes exist; sync shows warming       | Rejected or ambiguous beyond reconciliation; hand-reconcile |
| Simulated ordering  | S4 merged                                        | Exercise the full path against simulation in CI and locally | Mappings stored, no spend                            | Any duplicate-order evidence; stop and fix S2               |
| Real ordering       | S4 in staging with the key                       | Set up a second Role; watch the consumer place the order    | Provider identifiers stored; card shows provisioning | Ambiguous effect without reconciliation; pause the function |
| Warm-up observation | First order provisioned                          | Wait out 4–5 days; watch health climb                       | Gate opens on observed state                         | Health stalls below the floor; revisit V1-OUT-27            |

## Validation evidence

| Scope      | Command or evidence                 | Result                                                                                 | SHA/date             | Owner     |
| ---------- | ----------------------------------- | -------------------------------------------------------------------------------------- | -------------------- | --------- |
| Narrow     | per-slice tests above               | Green through S3.6                                                                     | `8a54b11`/2026-09-03 | Tharsihan |
| Repository | `pnpm check`                        | Green on every PR through #202                                                         | `8a54b11`/2026-09-03 | Tharsihan |
| Repository | `pnpm check:foundation`             | Green on every database or worker PR through #202                                      | `8a54b11`/2026-09-03 | Tharsihan |
| Repository | `pnpm test:e2e`                     | Green on #198 (identity split)                                                         | `e00d76c`/2026-09-03 | Tharsihan |
| Remote CI  | Verify + Database foundation per PR | Green on #180–#201; staging deploy run 33710972263 green with six functions registered | `054cf5b`/2026-09-03 | Tharsihan |

## Open decisions

| Decision                                           | Options/tradeoff                                                                                                                                                                  | Owner     | Needed by | Status/evidence                                                                                                                                                                                                                                                                                      |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| First and last name per mailbox                    | Split `sender_display_name` at the first space (no schema change; "Sarah at Warp" → "Sarah" / "at Warp") versus two new required columns and dialog fields (honest data, more UI) | Tharsihan | `S4`      | Decided 2026-09-02: the dialog takes first and last name per mailbox and the local part stays free (`sarah@`, `sarahhr@`). `sender_display_name` is replaced by `first_name` and `last_name`; the From name is "First Last" and a title such as "Head of Talent" lives in the signature. Lands in S4 |
| Drop `daily_cap`                                   | Drop it (nothing writes it; cap is display-only; DB doc expects the collapse) versus keep both columns unwritten                                                                  | Tharsihan | `S3`      | Decided 2026-09-02: drop in S3. The 15/day ceiling is Provena's `sending_policy` row; `provider_reported_daily_cap` is display-only and never governs                                                                                                                                                |
| Health-score source                                | Analytics `health_score` (documented 0–100, trailing window) versus account `stat_warmup_score`                                                                                   | Tharsihan | `S3`      | Decided 2026-09-02: gate on analytics `health_score`; store `stat_warmup_score` beside it and drop one after R1 if they never differ                                                                                                                                                                 |
| Mailbox product                                    | Google DFY (code 1) versus AirMail (code 2)                                                                                                                                       | Tharsihan | `R1`      | Decided 2026-09-02: Google for the pilot. Gmail recipients trust Gmail infrastructure; two-week guidance versus three; warm-up auto-enabled after setup. AirMail stays selectable per Role without code change                                                                                       |
| Is the health floor of 70 right for this account?  | Stored policy, so a migration rather than a deploy; the number is an assumption until R1 produces a series                                                                        | Tharsihan | `R1 + 5d` | Decided 2026-09-02: keep 70; review against R1's series with the stored sample counts                                                                                                                                                                                                                |
| Dialog behaviour when availability is unverifiable | Allow submit with a "confirmed at order time" note (the worker re-checks; a provider outage never blocks a CPL) versus block until the provider answers                           | Tharsihan | `S5`      | Decided 2026-09-02: allow submit with the note                                                                                                                                                                                                                                                       |
| Web-side `after()` wake                            | Adds Inngest to `apps/web` for sub-minute dispatch versus accepting one-minute cron latency                                                                                       | Tharsihan | later     | Decided 2026-09-02: deferred; one-minute cron latency is acceptable for provisioning                                                                                                                                                                                                                 |

## Progress log

| Date         | SHA       | Change or evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Next step                                                                               |
| ------------ | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `2026-09-02` | `742407f` | Plan drafted against a verified survey of the merged sending model on `main`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Start S1; open the Instantly account for P1/P3                                          |
| `2026-09-02` | `eae383e` | Instantly Hyper Growth purchased. Six read-only surveys re-verified the base; V2 OpenAPI fetched. Plan rewritten: S0 added, S3 keys on email, R1 split out                                                                                                                                                                                                                                                                                                                                                                                                             | Create the API key, run S0, cut S1 and S2 in parallel                                   |
| `2026-09-02` | `eae383e` | Probe script written and run with a throwaway `all:all` key (to be deleted): plan, empty account inventory, valid simulated quote and the last-name rule observed                                                                                                                                                                                                                                                                                                                                                                                                      | Owner reviews the plan; S0 commits the redacted fixtures and the readiness rows         |
| `2026-09-02` | `eae383e` | Official `@instantlyai/sdk@1.0.0-beta.1` unpacked and smoke-tested live: injected fetch, per-call signal, `ResponseError` 401/404, `FetchError` on timeout, no response validation; adopted as S3's transport                                                                                                                                                                                                                                                                                                                                                          | Owner reviews the plan                                                                  |
| `2026-09-02` | `eae383e` | Section-by-section review with the owner. Decisions: dialog-time availability check via an internal workflows route; explicit ambiguous state in the effect store; warm-up sample counts stored; first and last name replace the display name; drop `daily_cap`; analytics health score; Google pilot; keep 70; allow submit when unverified; wake deferred; Settings card shows mailbox counts                                                                                                                                                                        | Owner declares the plan final; then the implementation plan and Linear tickets          |
| `2026-09-02` | `eae383e` | CPL-experience review of the whole journey. Adopted: add a mailbox after setup via an extra-accounts order and a second event; edit name and signature until first send, carried by the sync; simulation as the submit-time check with no price shown; CPL-fixable versus Provena-ops failure split; collapsed line shows the next actionable fact; mailbox terminology and stale copy fixed. Deferred: overview entry point, cross-Role summary, retire, provisioning-duration copy, prefill, notifications                                                           | Owner declares the plan final                                                           |
| `2026-09-02` | `0e64231` | Plan declared final. Five independent re-verifications of the surveys at this head; drift recorded beside the notes. Implementation plan written: 32 tickets in six waves on an eight-migration spine. Two sequencing changes, no decision change: the first/last-name split lands before the S3 sync because the sync compares those columns; S5's retire command needs the one-domain-per-Role key replaced by a partial unique index                                                                                                                                | Create the Linear tickets; start wave 0 in parallel and S1.3 on the spine               |
| `2026-09-02` | `6563280` | Main moved 30 commits under wave 0: the A2 Role Brain slices landed an outbox dispatcher (`dispatch-a2-outbox-v1`), the three claim/publish/fail functions and an adapter, all locked to two role-brain events; wave 0 branches were rebased onto it and opened as PRs #180–#187. S1 is now a generalization of that dispatcher rather than a new one; S1.2 (drop the external event id) is cancelled because the merged adapter verifies that id; pgTAP suites 16–19 are taken so ours start at 20. Survey in the notes folder (`survey_a2_outbox_main.md`)           | Merge wave 0 PRs in order; start S1.3 as rewritten in PRO-12                            |
| `2026-09-03` | `9bfa028` | Wave 0 merged (#180–#187): redacted Instantly fixtures, outbox event names, effect subject identity, `SendingInfrastructurePort` and fake, config lockstep, the Instantly adapter, the internal sending-orders route. CI gitleaks scoped to the PR's own history (#192) after another branch tripped it                                                                                                                                                                                                                                                                | Wave 1: generalize A2's dispatcher                                                      |
| `2026-09-03` | `5400496` | Wave 1 merged (#188–#190): `claim_outbox_events` takes a registry-shaped event list, the worker adapters and live lane (`test:worker-foundation`), `dispatch-outbox-v1` on a one-minute cron plus scan event; A2's `pg_catalog.integer` cast and single-function deploy assertions fixed on the way. B1 done: staging deploy run 33710972263 green; Inngest Cloud shows six functions and `dispatch-outbox-v1` draining with no failures                                                                                                                               | Wave 2: the provider-effect store                                                       |
| `2026-09-03` | `77cc685` | Wave 2 merged (#194, #195): provider-effect functions over `app.idempotency_records` with claim, complete, fail, ambiguous and release; the database adapter and a conformance suite shared with the in-memory fake. B2 evidence recorded in Linear                                                                                                                                                                                                                                                                                                                    | Wave 3: identity split, then the warm-up sync                                           |
| `2026-09-03` | `054cf5b` | Wave 3 so far: `first_name`/`last_name` replace `sender_display_name` (#198, UI reviewed); warm-up sync writers, the global connection row and cap columns (#199; the migration seed was removed after the backup drill duplicated it, so the first probe creates the row); the `SendingSyncStore` port, worker adapters and in-memory store (#201). `reconcile-provider-v1` (#202) open: probe, observe, configure once, identity carry, `provider_not_configured` without a key                                                                                      | Merge #202; B3 needs `INSTANTLY_API_KEY` in staging and a deploy; then R1               |
| `2026-09-03` | `78226fc` | Wave 4: the provisioning intent loader and the order-recording writers (#204), then `provision-role-sending-v1` (#208), which checks availability, simulates, and places the order inside a provider effect keyed on the outbox event so a retry cannot buy twice. Availability and simulation run inside the effect rather than before it, so a crash between provider acceptance and recording cannot replay into a refusal on a domain Provena just bought                                                                                                          | Wave 5, then B4                                                                         |
| `2026-09-03` | `ef9b092` | Wave 5 UI: ordering, provisioning and failure states on the card and the Company register (#206); the dialog's on-blur availability check and submit-time simulation (#205); adding a mailbox to an ordered domain (#209); correcting an unsent mailbox's identity and replacing a refused domain, with a partial unique index so a Role can hold a retired domain beside a live one (#212). The browser suite caught a defect no unit test could: at the three-mailbox ceiling the card drops the control and unmounts the dialog, taking the success message with it | Settings card, then the title change                                                    |
| `2026-09-03` | `ef69c6a` | The hosted deploy runs pgTAP against the live staging database, and several suites assumed one no traffic had touched. `reconcile-provider-v1` writes the global connection row on every cron tick, so from its first run every staging deploy failed, and the same step exists in the production workflow. Fixed in #210: suites establish their own preconditions inside the transaction they already roll back, proven green both against a database seeded to look like staging and after a clean reset                                                            | Treat "assert a table is empty" as a defect in any suite that reaches a hosted database |
| `2026-09-03` | `9242917` | B3 closed. Staging deploy run 33801039420 green; Inngest Cloud shows thirteen functions and `reconcile-provider-v1` on its fifteen-minute cron; run `01M1MFDKA0G7144SYZ2D5P00S9` returned `probed: 1` with every other count zero, a real read against an empty workspace. The Settings connection card now reads the stored row rather than a fixture tile (#214), completing the eight-migration spine                                                                                                                                                               | B4, then R1                                                                             |

## Completion and archive

- [ ] Every acceptance criterion above is evidenced.
- [ ] Every stack branch targets its recorded base and both CI jobs are green.
- [ ] The Instantly adapter's observed behavior is recorded in
      `docs/INTEGRATION_API_READINESS.md` with `Observed` evidence, not `Documented`.
- [ ] AGENTS.md and README boundary paragraphs state what became live.
- [ ] Any PRD number the account contradicts is amended rather than left stale,
      and V1-OUT-3's "Sarah at Warp" example becomes "Sarah Chen" with the
      title in the signature.
- [ ] Provider credentials, schedules, dead-letter alerting and rollback are
      recorded in the relevant runbook.
- [ ] Plan status is `Done` or `Superseded`.

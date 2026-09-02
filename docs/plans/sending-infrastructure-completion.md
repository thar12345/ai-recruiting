# Sending infrastructure completion implementation plan

| Field                    | Value                                                          |
| ------------------------ | -------------------------------------------------------------- |
| Status                   | `Draft`                                                        |
| Owner                    | Tharsihan (Engineer B)                                         |
| Tracking                 | `N/A`                                                          |
| Target                   | V1 — PRD §3.4 "Sending infrastructure"                         |
| Target branch            | `main`                                                         |
| Verified repository base | `742407fa6f2ae93404aa9ef52c170d9ddeb40f76`                     |
| Last verified            | `2026-09-02`                                                   |
| Review cadence           | After each slice merges, and whenever an F5 spike answer lands |

## Outcome

A Role's sending domain and its mailboxes are really ordered and provisioned
through Instantly, and the warm-up state the Outreach tab shows is really
Instantly's, so the launch gate blocks on an observed fact rather than on a
value nothing writes.

The setup model, its rules, and its UI already exist and persist. What does not
exist is any path from the durable intent that setup records to a provider that
acts on it. This plan closes exactly that gap and stops there.

### Success measures

- Setting up sending on a Role results in a domain ordered at Instantly and up
  to three mailboxes provisioned on it, each with slow ramp enabled, without a
  CPL leaving the OS.
- `app.sending_inboxes.warmup_status`, `warmup_health_score`,
  `warmup_started_at` and `safe_to_send_at` are written from Instantly on a
  schedule, so a mailbox created by the product path can reach `ready`.
- `private.launch_campaign`'s warmed-inbox gate opens on observed provider
  state. It is still blocked by the published-members gate, which this plan does
  not address.
- A retried or duplicated dispatch cannot place a second paid domain order.
- The Outreach tab distinguishes ordering, provisioning, warming, ready, and
  every failure the provider can produce.

## Current evidence

### What already exists and must not be rebuilt

Landed on `main` in #169, #170 and #171 (merged 2026-09-02). Everything below
persists and is covered by pgTAP and browser tests; a slice in this plan adds a
provider behind it rather than reimplementing it.

| Capability                         | Where it lives                                                                  | What it guarantees                                                                                              |
| ---------------------------------- | ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| One command sets a Role up         | `private.setup_role_sending`                                                    | Domain, up to three mailboxes, draft campaign, first version, idempotency record and one outbox row, atomically |
| One domain per Role                | `sending_domains.role_id` NOT NULL UNIQUE, `sending_domains_role_company_check` | A domain belongs to exactly one Role, and that Role belongs to the domain's Company                             |
| At most three live mailboxes       | `sending_inboxes_domain_limit_check` (deferred constraint trigger)              | A fourth non-retired mailbox cannot be written by any path, including hand-written SQL                          |
| Identity belongs to the mailbox    | `sender_display_name`, `signature_text` NOT NULL on `app.sending_inboxes`       | Address, display name and signature are three facts about one person and cannot disagree                        |
| A sent identity is frozen          | `sending_inboxes_freeze_sent_identity`                                          | A mailbox that has sent cannot be renamed; retire and replace instead                                           |
| Thresholds are data, not constants | `app.sending_policy` — 96h, health 70, cap 15                                   | Changing any of the three is a settings edit, not a deploy                                                      |
| Capacity is derived                | `resolveRoleSendingCapacity` in `packages/domain/src/outreach-setup.ts`         | 15 × sendable mailboxes; the provider's own reported cap is stored beside ours, never over it                   |
| Warm-up gate                       | `evaluateInboxWarmupGate`, `private.inbox_warmup_is_ready`                      | Elapsed floor AND health floor, both read from the policy row                                                   |
| Launch is hard-blocked             | `private.launch_campaign`                                                       | Five gates, none overridable, evaluated in the database rather than the browser                                 |
| Archiving keeps the infrastructure | `roles_archive_stops_campaign`                                                  | Archiving stops the campaign and keeps domain and mailboxes attached, so un-archiving restores them             |
| Setup UI                           | `setup-sending-dialog.tsx`, `sending-setup-card.tsx`, `launch-card.tsx`         | One button does everything; the card is status-only; every mailbox field is labelled for a CPL                  |
| Company register                   | `private.load_company_sending_infrastructure`                                   | Every domain for a client, the Role it belongs to, and the person each mailbox sends as                         |

The Outreach tab's sequence editor, candidate preview, publish dialog and member
tables are **not** in that list. They are module constants in
`apps/web/src/features/roles/components/outreach-screen.tsx`, owned by a later
slice, and nothing in this plan makes them real.

### What is missing

| Claim                                                                                     | Evidence or reproduction                                                                                                                                                                                                                                                                                                    | Source/path                                                                                     | Verified at          |
| ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | -------------------- |
| Setup persists a Role's domain, mailboxes and sender identity, and appends one outbox row | `pnpm db:test` suite 08; `pnpm test:e2e` `outreach-sending.spec.ts`                                                                                                                                                                                                                                                         | `supabase/migrations/20260902004107_role_owned_sending.sql`                                     | `742407f`/2026-09-02 |
| Nothing reads `app.outbox_events`                                                         | No SQL, TypeScript, or Inngest reader; only writer is `setup_role_sending`                                                                                                                                                                                                                                                  | `apps/workflows/src/app/api/inngest/route.ts` registers a canary                                | `742407f`/2026-09-02 |
| `private.claim_outbox_events` does not exist                                              | Zero matches in `supabase/migrations`; ADR 0005 specifies it                                                                                                                                                                                                                                                                | `docs/adr/0005-transactional-outbox-dispatch.md`                                                | `742407f`/2026-09-02 |
| `app.outbox_events` is revoked from `provena_worker`                                      | Baseline default-deny loop revokes, then grants `select` to `provena_backup`                                                                                                                                                                                                                                                | `supabase/migrations/20260830020852_create_v1_product_schema_baseline.sql`                      | `742407f`/2026-09-02 |
| The written event neither names nor shapes itself like a registered one                   | Registry holds five `provena/<name>.v1` entries; setup writes the bare `role_sending.setup_requested`. Its payload is `{sendingDomainId, companyId, roleId, sendingInboxIds}` against a `.strict()` envelope wanting `{candidacyId, causationId, companyId, correlationId, outboxEventId, recordId, roleId, schemaVersion}` | `packages/contracts/src/outbox-events.ts`                                                       | `742407f`/2026-09-02 |
| Nothing writes warm-up telemetry                                                          | No `update` assigns those columns in any migration or seed; only the e2e fixture                                                                                                                                                                                                                                            | `apps/web/e2e/outreach-fixture.ts`                                                              | `742407f`/2026-09-02 |
| `OutboxDispatchPort` and `ProviderIdempotencyPort` have no database adapter               | Only implementations are in-memory fakes used by testkit tests                                                                                                                                                                                                                                                              | `packages/testkit/src/outbox-fakes.ts`, `provider-fakes.ts`                                     | `742407f`/2026-09-02 |
| Provider ports, HTTP deadline/retry classification and the PII-safe log projection exist  | Written, exported, unimplemented                                                                                                                                                                                                                                                                                            | `packages/application/src/outreach-ports.ts`, `packages/integrations/src/outreach/execution.ts` | `742407f`/2026-09-02 |
| No Instantly credential is defined anywhere in config                                     | `INSTANTLY_API_KEY` / `INSTANTLY_WEBHOOK_SECRET` named in deployment doc only                                                                                                                                                                                                                                               | `packages/config/src`, `.env.example`                                                           | `742407f`/2026-09-02 |
| No Instantly account exists and no spike has run                                          | Spike rows P1 and P3 are `Planned`                                                                                                                                                                                                                                                                                          | `docs/plans/engineer-b-provider-spike-decisions.md`                                             | `742407f`/2026-09-02 |

### Known gaps and assumptions

- **The done-for-you ordering endpoint is assumed, not confirmed.**
  `docs/INTEGRATION_API_READINESS.md` records Instantly as a conditional go with
  the plan, ordered account type, warm-up policy and webhook entitlement all
  unverified. If ordering is not on the selected plan, S4 changes shape: a CPL
  orders in Instantly's own UI and the OS records the result. S1–S3 and S5 are
  unaffected, which is why S4 is last.
- **The account type sets the cap ceiling and the warm-up criteria.** The spike
  plan states both derive from it. Provena's 15/day governs when the two
  disagree and the lower number always wins, so a lower provider cap is a
  correctness problem, not a display problem.
- **Warm-up costs 4–5 days of wall clock.** No amount of implementation speed
  compresses it. The first real order should be placed at the start of S3, not
  at the end of S4, or validation waits on the clock.
- **A real order is a paid, irreversible external side effect.** It requires
  recorded account-owner approval per the spike plan's own rule.

## Scope

### In scope

PRD §3.4 "Sending infrastructure" only: V1-OUT-1, V1-OUT-2, V1-OUT-3,
V1-OUT-4, V1-OUT-5, V1-OUT-26, V1-OUT-27.

- Ordering a Role's domain and provisioning up to three mailboxes on it.
- Enabling Instantly's slow ramp on every provisioned mailbox.
- Reading warm-up status and health back, and writing the projected
  safe-to-send date from stored policy.
- The outbox dispatch path required to reach a provider at all.
- Duplicate-order protection for a paid side effect.
- The Outreach tab states that provisioning and its failures introduce.

### Non-goals

- **Sending any email.** V1-OUT-20/21 and the send-time enforcement of the
  15/day cap are explicitly later; the PRD already states nothing enforces the
  cap because nothing sends.
- Sequence persistence, candidate publication, contact enrichment, and the
  campaign-member gate — all still fixture-backed, and the reason
  `launch_campaign` stays unreachable after this plan.
- Reply webhooks and Triage ingress.
- Personal Gmail connection, deferred by product decision on 2026-09-01.
- HeyReach, Crust Data, Slack, and Crunchbase.

### Constraints

- A provider network call never runs inside a database transaction, and durable
  intent is persisted before any external side effect (ADR 0005).
- Every mailbox is a person, never a function address, and its display name and
  signature freeze once it has sent.
- Supabase SQL migrations are the sole DDL authority; the worker's new grants
  and claim functions land as forward migrations with pgTAP.
- Events carry versioned, validated, non-sensitive identifiers only. Provider
  responses must not put message bodies, candidate profiles or credentials into
  an event payload or a log line.
- No paid order, real send, or hosted mutation without explicit task-specific
  approval and the relevant runbook.
- Any new `app.*` table needs an explicit disposition in
  `scripts/backup/classification.ts`, or the backup classification check fails.
- A provider call is logged through a projection that carries no address, no
  message text and no credential — `describeOutreachSendRequest` is the shape to
  copy. `ProviderCallError` is safe to persist by design; a raw response is not.

## Sources and decisions

| Question                                    | Authority                                    | Consequence for this plan                                                                       |
| ------------------------------------------- | -------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| How is a domain ordered?                    | PRD V1-OUT-1                                 | Through Instantly's done-for-you service, from inside the OS. One domain per Role.              |
| How many mailboxes, and named how?          | PRD V1-OUT-2                                 | Up to three, each a different named person. Never a function address.                           |
| What governs the daily cap?                 | PRD V1-OUT-5                                 | Provena's 15 governs. Where ours and the provider's disagree, the lower wins and ours is lower. |
| When is a mailbox allowed to send?          | PRD V1-OUT-27, V1-OUT-4                      | Stored policy: elapsed-time floor and health floor, both ours. Hard block, no override.         |
| How does intent reach a provider?           | ADR 0005                                     | Transactional outbox, claimed by a worker, with retry, idempotency and dead-letter boundaries.  |
| What may an ambiguous provider call assume? | `packages/application/src/outreach-ports.ts` | Accepted / rejected / ambiguous. An ambiguous order must reconcile, never silently re-order.    |
| Is the Instantly plan sufficient?           | `docs/INTEGRATION_API_READINESS.md`          | Unresolved. Conditional go. Recorded under **Open decisions**.                                  |

## Architecture and contract impact

| Surface                  | Current behavior                                                         | Intended change                                                                                  | Compatibility or failure concern                                                                      |
| ------------------------ | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| Product/domain           | Warm-up gate evaluates stored policy against columns nothing writes      | Unchanged rules; the operands become observed                                                    | The gate starts opening for the first time. Anything assuming it never opens is now wrong.            |
| Data/migrations          | Outbox written, unreadable; no provider-identifier columns on the domain | Worker grants, claim/finalize functions, provider identifier and provisioning-state columns      | Forward-only. New columns nullable until provisioning writes them; a pre-existing row stays valid.    |
| API/events/serialization | `role_sending.setup_requested` written but unregistered                  | Register it with a validated, identifier-only payload                                            | Rows already written must validate under the registered schema, or the first drain dead-letters them. |
| UI/copy/accessibility    | Card shows no-domain, warming, ready, live                               | Add ordering, provisioning, and provider-failure states with real copy                           | Failure copy must say what a CPL can do, not surface provider error text.                             |
| Providers/workflows      | One Inngest canary; no adapter behind any port                           | An outbox scan function, a warm-up sync schedule, and an Instantly adapter behind existing ports | Retry and concurrency boundaries must be declared. A duplicated order costs money.                    |
| Config/security/privacy  | No provider credential defined                                           | Add the Instantly credential to the config schema and `.env.example` names                       | Credential never logged. A fixture "connected" label must not authorize a provider operation.         |
| Operations/observability | No provider call to observe                                              | Correlation-ID-linked, sanitized dispatch and provisioning logs; dead-letter visibility          | Logs must carry identifiers, never mailbox contents or credentials.                                   |

### Invariants

- Durable intent is written and committed before any provider call.
- The same intent, dispatched twice, produces at most one paid order.
- Provena's 15/day is the ceiling regardless of what the provider reports, and
  the provider's own figure stays visible rather than being overwritten.
- A mailbox is a person; provisioning never invents a function address.
- A mailbox that has sent cannot change the person it sends as.
- Launch stays hard-blocked while any gate is unmet, including after this plan.

### Failure and degraded behavior

- **Provider unreachable or timed out:** the outcome is ambiguous, never
  assumed failed. The row stays claimable under the retry schedule and the card
  says the order is still in flight.
- **Order rejected:** terminal. The card shows the domain was refused and offers
  the CPL a different domain, without discarding the Role's setup.
- **Credential missing or unconfigured:** the dispatcher records a terminal
  `provider_not_configured` outcome rather than retrying forever or
  dead-lettering as an unknown event type.
- **Warm-up sync fails:** last known values stand with their observation time.
  Stale telemetry never counts as readiness; the gate stays shut.
- **Provider reports a cap below 15:** the lower number governs and the
  disagreement is surfaced, because the PRD's per-Role capacity maths is wrong
  for that account type.

## Delivery graph

```text
S1 ──► S2 ──► S3 ──► S4 ──► S5
```

Serial by necessity: every slice needs the dispatch path S1 introduces, and all
of them contend for `supabase/migrations` and the local Supabase instance.

| ID  | Outcome                                                       | Branch                             | Base branch/PR | Base SHA                                   | Depends on | Owner     | Status  | PR    |
| --- | ------------------------------------------------------------- | ---------------------------------- | -------------- | ------------------------------------------ | ---------- | --------- | ------- | ----- |
| S1  | The outbox is drained and this event type is registered       | `feat/drain-the-outbox`            | `main`         | `742407fa6f2ae93404aa9ef52c170d9ddeb40f76` | `N/A`      | Tharsihan | Planned | `N/A` |
| S2  | A retried dispatch cannot place a second paid order           | `feat/provider-idempotency-store`  | `S1`           | `<record at branch time>`                  | `S1`       | Tharsihan | Planned | `N/A` |
| S3  | Warm-up state on the card is Instantly's, not a fixture's     | `feat/instantly-warmup-sync`       | `S2`           | `<record at branch time>`                  | `S1, S2`   | Tharsihan | Planned | `N/A` |
| S4  | Setting up sending really orders a domain and its mailboxes   | `feat/instantly-provisioning`      | `S3`           | `<record at branch time>`                  | `S3`       | Tharsihan | Planned | `N/A` |
| S5  | The card tells the truth while provisioning and when it fails | `feat/sending-provisioning-states` | `S4`           | `<record at branch time>`                  | `S4`       | Tharsihan | Planned | `N/A` |

### Stack rules

- A stacked pull request targets its immediate predecessor, not `main`.
- Record each slice's exact base SHA when its branch is cut; the plan-level base
  dates current-state claims only.
- S1 and S2 need no Instantly account and are the whole critical path out of
  today's dead end. Start them before the account exists.
- S3 is the first slice that can fail for a reason outside the repository. Do
  not begin it until spike P1 and P3 have recorded entitlement answers.
- S4 is the only slice with a paid, irreversible side effect. Build and test it
  against the order-simulation endpoint; a real order is a separate, approved,
  recorded act.

## Concurrency and conflict map

| Path or resource                          | Writers/users    | Conflict or side effect                                         | Coordination rule                                                       | Owner     |
| ----------------------------------------- | ---------------- | --------------------------------------------------------------- | ----------------------------------------------------------------------- | --------- |
| `supabase/migrations`                     | `S1, S2, S4`     | Revision head, ledger count, and the provisioner inventory      | One migration in flight at a time; rebase and re-run `check:foundation` | Tharsihan |
| `supabase/tests/01_foundations_*.sql`     | `S1, S2, S4`     | Counts merge cleanly and wrongly when two branches each add one | Re-derive counts after every rebase; never trust a clean auto-merge     | Tharsihan |
| Local Supabase, ports 3000/3001/54322     | all              | `check:foundation` resets data; e2e fixtures leave owned rows   | Serialize; do not run two database gates concurrently in one checkout   | Tharsihan |
| `packages/contracts/src/outbox-events.ts` | `S1`             | Registry is a shared catalogue other slices will extend         | S1 owns it for this plan                                                | Tharsihan |
| Instantly account and its credit balance  | `S3, S4`, spikes | Two probes interfere; an order costs money                      | One probe at a time; a paid order needs recorded owner approval         | Tharsihan |

### Handoff contract

- A slice reports: its merged SHA, which gates ran, the migration revision head
  it left behind, and any provider identifier shape it observed.
- S3 hands S4 a sanitized warm-up fixture and the observed account type.
- Local Supabase is left running but reset; no branch leaves a dev server or a
  claimed outbox row behind.

## Slice details

### S1 — The outbox is drained and this event type is registered

**Outcome:** A row written by `setup_role_sending` is claimed by a scheduled
worker, dispatched to a registered handler, and finalized — instead of sitting
unread forever.

**Base branch/PR:** `main` · **Base SHA:** `742407fa6f2ae93404aa9ef52c170d9ddeb40f76` · **Depends on:** `N/A`

**Owned paths and resources:**

- `packages/contracts/src/outbox-events.ts` — the registry gains this event.
- `supabase/migrations` — worker grants and the claim/finalize functions.
- `packages/database` — the first real `OutboxDispatchPort` implementation.
- `apps/workflows` — the scan function and its schedule.

**Behavior and boundaries:**

- Registering this event is not a one-line addition. Three things disagree and
  all three must be settled in this slice:
  - **The name.** Every registered event is `provena/<name>.v1`; setup writes the
    bare `role_sending.setup_requested`.
  - **The payload shape.** The envelope is `.strict()` and wants
    `candidacyId`, `causationId`, `companyId`, `correlationId`, `outboxEventId`,
    `recordId`, `roleId`, `schemaVersion`. Setup writes `sendingDomainId`,
    `companyId`, `roleId` and `sendingInboxIds` — six fields missing, two that
    would be rejected outright.
  - **The rows already written.** They cannot validate as written, so this slice
    either migrates them to the new name and shape or discards them on purpose.
    No production row exists; local and CI rows do.
- So the work is a migration that changes what `setup_role_sending` writes,
  plus a per-event schema extending the envelope the way
  `companyBrainGenerationRequestedEnvelopeSchema` does — pinning the fields this
  event always carries and nulling the ones it never does.
- The payload stays identifiers only. `findUnsafeEventValues` runs over it before
  the schema does, so a mailbox local part or a person's name in the payload is
  rejected as personal data rather than merely failing validation.
- The function is already specified and must match:
  `docs/INNGEST_AND_INTEGRATION_CONTRACTS.md` fixes `dispatch-outbox-v1` as an
  event trigger plus a `*/1 * * * *` cron, recovery lane, 8 retries, concurrency
  1 per environment. Do not invent a different shape.
- `provena_worker` gains exactly the privileges the claim path needs, and no
  more; the table stays default-deny to every other role. It currently holds no
  table privilege anywhere in the schema — access is `execute` on a protected
  function, so the claim path is a function, not a grant on `app.outbox_events`.
- The migration must bump `MAX_SCHEMA_REVISION` in
  `packages/database/src/schema-compatibility.ts` to its own timestamp in the
  same change; `pnpm lint:schema-compatibility` asserts exact equality with the
  newest migration filename and fails otherwise.
- Claiming honours the lease, attempt count, retry schedule and dead-letter
  boundary ADR 0005 specifies.
- With no provider configured, the handler records a terminal
  `provider_not_configured` outcome. It does not retry forever and does not
  dead-letter as an unknown event type.

**Acceptance criteria:**

- [ ] A setup writes a row; the scan function claims, dispatches and finalizes it.
- [ ] An unregistered event type dead-letters rather than crashing the worker.
- [ ] A second worker cannot claim a leased row.
- [ ] A lease that expires becomes claimable again without duplicating work.
- [ ] `provena_web` still cannot read or write the outbox directly.
- [ ] Rows written before this slice are migrated to the registered name and
      envelope shape, or discarded deliberately — they cannot validate as written.

**Validation:** `pnpm db:test` (claim, lease, grants), `pnpm check`,
`pnpm check:foundation`.

**Documentation and observability:** ADR 0005 status updated to reflect a live
claim path. Dispatch logs carry the correlation ID and no payload contents.

**Risk, rollout, rollback:** Risk — a wrong grant widens worker access; pgTAP
asserts the exact privilege set. Rollback — disable the schedule; rows accumulate
unread, which is today's behavior.

**Handoff:** the migration revision head, and confirmation that existing rows drained.

---

### S2 — A retried dispatch cannot place a second paid order

**Outcome:** A durable idempotency store stands behind the existing
`ProviderIdempotencyPort`, so a retry, a redeploy, or an ambiguous timeout
cannot buy the same domain twice.

**Base branch/PR:** `S1` · **Depends on:** `S1`

**Owned paths and resources:**

- `supabase/migrations` — the claim/complete/fail/release state for a provider effect.
- `packages/database` — the port implementation replacing the in-memory fake.

**Behavior and boundaries:**

- A claim is exclusive; a second attempt on the same key observes the first.
- An ambiguous outcome leaves the claim held for reconciliation, never released
  as if the call had not happened.
- Recovering an ambiguous claim reconciles against the provider before acting.

**Acceptance criteria:**

- [ ] Two concurrent dispatches of one intent produce one claim.
- [ ] An ambiguous outcome is recoverable and never re-issues the effect blindly.
- [ ] A released claim can be legitimately retried.
- [ ] `executeProviderEffect` passes against the database store, not only the fake.

**Validation:** `pnpm db:test`, `pnpm check`, `pnpm check:foundation`.

**Risk, rollout, rollback:** Risk — the whole point is a paid duplicate; the
concurrency test is the acceptance evidence, not a nicety.

---

### S3 — Warm-up state on the card is Instantly's, not a fixture's

**Outcome:** A scheduled sync writes real warm-up status, health score, start
time and projected safe-to-send date, so a mailbox created by the product path
can reach `ready` and the launch gate's warmed-inbox condition can open.

**Base branch/PR:** `S2` · **Depends on:** `S1, S2` and spike P1/P3 answers

**Owned paths and resources:**

- `packages/integrations/src/outreach/instantly/` — the adapter, following the
  `jd-extraction` structure and exported as its own package subpath.
- `packages/config` and `.env.example` — the credential name. It is a
  **workflows** secret, not a web one: `apps/workflows` may import only
  `@provena/config/workflows`, and `packages/integrations` may not import
  `@provena/config` at all under the dependency-cruiser boundary. The key is
  therefore a constructor parameter handed to the adapter by the Inngest
  composition root, never read by the adapter itself.
- Adding the variable is a lockstep change across five places or
  `pnpm lint:environment` fails: the `WORKFLOWS_RUNTIME_ENVIRONMENT_NAMES`
  constant, the zod schema, the `WorkflowsConfig` interface, `parseWorkflowsEnv`,
  and exactly one `process.env.INSTANTLY_API_KEY` read in `workflows.ts`. A
  manifest check asserts precisely one read per declared name. Config test
  fixtures need the value too, or every full-environment test fails.
- `apps/workflows` — the sync schedule.

**Behavior and boundaries:**

- Read-only. This slice provisions nothing and spends nothing.
- The projected safe-to-send date is computed from stored policy, not from
  anything Instantly reports about readiness.
- The provider's reported cap is stored beside Provena's, never over it.
- A failed sync leaves the last observation and its timestamp standing; stale
  telemetry never satisfies the gate.
- The credential never reaches a log line or an event payload.

**Acceptance criteria:**

- [ ] A mailbox with no provider record stays `not_started` rather than erroring.
- [ ] Observed status and health write through and drive the existing gate.
- [ ] A provider timeout is ambiguous and retried, not recorded as a failure.
- [ ] Contract tests cover success, empty, rate-limited, timeout and malformed responses.
- [ ] No fixture "connected" label can authorize a sync.

**Validation:** adapter contract tests against sanitized fixtures, `pnpm check`,
`pnpm check:foundation`, `pnpm test:e2e`.

**Documentation:** `docs/INTEGRATION_API_READINESS.md` gains observed evidence
for the warm-up rows; AGENTS.md and README boundary paragraphs updated.

**Handoff:** the sanitized warm-up fixture and the observed account type, which
S4 needs and which decides whether the cap maths holds.

---

### S4 — Setting up sending really orders a domain and its mailboxes

**Outcome:** Confirming Setup Sending results in a domain ordered at Instantly
and up to three named-person mailboxes provisioned on it with slow ramp on.

**Base branch/PR:** `S3` · **Depends on:** `S3`

**Behavior and boundaries:**

- Ordering happens in the dispatcher, never in the server action.
- Provider identifiers are stored on the domain and mailbox rows as they arrive,
  so a partially provisioned Role is recoverable rather than ambiguous.
- Mailbox local parts are the people the CPL named. Provisioning never
  substitutes a function address, and never exceeds three.
- Slow ramp is set explicitly, not assumed to default on.
- Built and tested against order simulation. A real order is a separate act with
  recorded account-owner approval.

**Acceptance criteria:**

- [ ] A simulated order records the provider identifier and moves the domain state.
- [ ] Partial provisioning — domain ordered, second mailbox failed — is recoverable and visible.
- [ ] A duplicate dispatch places one order.
- [ ] A rejected domain is terminal and lets the CPL choose another without losing setup.
- [ ] The three-mailbox ceiling holds against a provider that would allow five.

**Validation:** contract tests, `pnpm db:test`, `pnpm check`,
`pnpm check:foundation`, `pnpm test:e2e`.

**Risk, rollout, rollback:** Risk — this is the paid, irreversible slice; it
merges behind simulation and is enabled for real orders separately. Rollback —
disable dispatch for the order event; already-ordered domains are not
un-orderable and must be reconciled by hand.

---

### S5 — The card tells the truth while provisioning and when it fails

**Outcome:** The Outreach tab and the Company register show ordering,
provisioning and every provider failure, and the Settings connection card
reflects real configuration rather than a fixture label.

**Base branch/PR:** `S4` · **Depends on:** `S4`

**Behavior and boundaries:**

- New states are derived from stored rows, not from client guesswork.
- Failure copy tells a CPL what to do next and never surfaces raw provider text.
- Every state keeps its keyboard operation, focus visibility and contrast, and
  is legible at 320px.
- Copy comes from `apps/web/messages/en.json`.

**Acceptance criteria:**

- [ ] Ordering, provisioning, order-failed and provider-unreachable each render distinctly.
- [ ] No state is distinguished by colour alone.
- [ ] The Settings card cannot claim a connection that config does not support.
- [ ] Axe reports no violations in the new states.

**Validation:** `pnpm check`, `pnpm test:e2e` at relevant viewports.

**Documentation:** boundary paragraphs in AGENTS.md and README updated to state
that sending provisioning is live and what remains fixture-backed.

## Rollout and recovery

| Phase               | Entry condition                           | Action                                     | Evidence                              | Abort/rollback condition                                    |
| ------------------- | ----------------------------------------- | ------------------------------------------ | ------------------------------------- | ----------------------------------------------------------- |
| Drain enabled       | S1 merged, gates green                    | Enable the scan schedule locally           | Existing rows finalize                | Dead-letter growth; disable the schedule                    |
| Read-only sync      | S3 merged, account entitlements recorded  | Enable warm-up sync against a test account | Observed status writes through        | Repeated ambiguous outcomes; disable the schedule           |
| Simulated ordering  | S4 merged                                 | Exercise the full path against simulation  | Provider identifiers stored, no spend | Any duplicate-order evidence; stop and fix S2               |
| First real order    | Simulation clean, owner approval recorded | Place one order for one pilot Role         | Domain and mailboxes exist; ramp on   | Rejected or ambiguous beyond reconciliation; hand-reconcile |
| Warm-up observation | First order provisioned                   | Wait out 4–5 days; watch health climb      | Gate opens on observed state          | Health stalls below the floor; revisit V1-OUT-27            |

## Validation evidence

| Scope      | Command or evidence                 | Result  | SHA/date             | Owner     |
| ---------- | ----------------------------------- | ------- | -------------------- | --------- |
| Narrow     | per-slice tests above               | Planned | `742407f`/2026-09-02 | Tharsihan |
| Repository | `pnpm check`                        | Planned | `742407f`/2026-09-02 | Tharsihan |
| Repository | `pnpm check:foundation`             | Planned | `742407f`/2026-09-02 | Tharsihan |
| Repository | `pnpm test:e2e`                     | Planned | `742407f`/2026-09-02 | Tharsihan |
| Remote CI  | Verify + Database foundation per PR | Planned | `742407f`/2026-09-02 | Tharsihan |

## Open decisions

| Decision                                               | Options/tradeoff                                                                                     | Owner     | Needed by | Status/evidence                                      |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- | --------- | --------- | ---------------------------------------------------- |
| Is done-for-you ordering on the selected plan?         | If not, S4 becomes "CPL orders in Instantly, OS records it" — same screens, much less code           | Tharsihan | `S4`      | Open. Spike P1/P3 `Planned`.                         |
| What account type is ordered, and what does it cap at? | Sets the cap ceiling and warm-up criteria. Below 15 breaks V1-OUT-5's 45/day capacity maths          | Tharsihan | `S3`      | Open. Readiness doc flags PRD numbers as superseded. |
| Are per-mailbox warm-up analytics readable?            | If not, warm-up cannot be observed and V1-OUT-26/27 need a different source or a manual attestation  | Tharsihan | `S3`      | Open.                                                |
| Is the health floor of 70 right for this account?      | Stored policy, so a settings change rather than a deploy — but the number is currently an assumption | Tharsihan | `S3`      | Open. PRD calls 4–5 days a measured assumption.      |
| Does an ambiguous order reconcile by listing orders?   | Decides whether S2's recovery path can be automatic or needs an operator                             | Tharsihan | `S4`      | Open.                                                |

## Progress log

| Date         | SHA       | Change or evidence                                                           | Next step                                      |
| ------------ | --------- | ---------------------------------------------------------------------------- | ---------------------------------------------- |
| `2026-09-02` | `742407f` | Plan drafted against a verified survey of the merged sending model on `main` | Start S1; open the Instantly account for P1/P3 |

## Completion and archive

- [ ] Every acceptance criterion above is evidenced.
- [ ] Every stack branch targets its recorded base and both CI jobs are green.
- [ ] The Instantly adapter's observed behavior is recorded in
      `docs/INTEGRATION_API_READINESS.md` with `Observed` evidence, not `Documented`.
- [ ] AGENTS.md and README boundary paragraphs state what became live.
- [ ] Any PRD number the account contradicts is amended rather than left stale.
- [ ] Provider credentials, schedules, dead-letter alerting and rollback are
      recorded in the relevant runbook.
- [ ] Plan status is `Done` or `Superseded`.

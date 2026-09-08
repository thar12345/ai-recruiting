# Contact enrichment — architecture

| Field                    | Value                                                                                                                                         |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Status                   | `Accepted baseline — revision 4; owner approved 2026-09-06`                                                                                   |
| Owner                    | Tharsihan (Engineer B)                                                                                                                        |
| Target                   | V1 — Publishing & sending, the enrichment slice; nothing here is implemented                                                                  |
| Product authority        | [`requirements.md`](./requirements.md) and [`screens.md`](./screens.md), signed off 2026-09-06; technical clarifications preserve those rules |
| Binding alignment        | [`../outreach/arch-alignment.md`](../outreach/arch-alignment.md): migration owners 4/5/7, pgTAP 40/41/43, shared objects and four build waves |
| Settled decisions        | [`../outreach/decisions.md`](../outreach/decisions.md), authoritative over stale PRD text                                                     |
| Verified repository base | `5f00f87b61d2691236bd12d5a27bd71c001c7aee`                                                                                                    |
| Last verified            | `2026-09-06`                                                                                                                                  |

**Delivery-planning update — 2026-09-06.** The owner approved the reviewed architecture baseline and requested implementation plans and Linear tickets. Planning now uses merged HEAD `917a6a458f573ace43e35ff43d5eb74c598b0e62` (main `9bd06cefa8b7f7d51907e24c0560e63782d31cc5`). The historical evidence base above is retained; current-code deltas and checks are recorded in [the delivery plan](./plan.md). Alignment revision 3.2 preserves all thirteen logical migrations and moves the planned suites to 37–50 because main now owns suite 36. Provider proof, hosted activation and first-send authority remain separate gates.

This is the accepted target architecture; [plan.md](./plan.md) owns delivery. Revision 4
repairs call pacing, durable recovery, transactional safety, wire contracts and
metric definitions. Prior review verdicts describe prior revisions; this revision
has completed an independent consistency review; execution and provider proof
remain outstanding. Requirements and screens retain their product sign-off.

Only the dated [Phase A probe](../outreach/crust-probe-findings.md) is live Crust
evidence: contact enrichment was disabled on 2026-09-06, the personal-email
`status` field existed, and Phase B did not run. Public API facts in §3.3 are
**Documented**, not observations of the operator's account. No provider was called
and no hosted gate was changed by this architecture review.

## 1. The verified starting position

### 1.1 Checked foundation

| Asset                                                                                                                                | Evidence                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `app.enrichment_attempts` with its two unique keys, outcome list, cost pair and `contact_method_id` FK                               | `supabase/migrations/20260830020852_create_v1_product_schema_baseline.sql:1603-1655`                             |
| `app.contact_methods` with `(person_id, normalized_value)` unique and the verification check                                         | baseline `:1567-1602` (`:1591` — `invalid` needs `invalidated_at`; `risky`/`unverified` need null `verified_at`) |
| `app.provider_connections`, `app.connection_status` enum (`pending…revoked`)                                                         | baseline `:2591-2615`, `:126-132`                                                                                |
| `app.contact_safety_checks` (phases `surface`, `send`)                                                                               | baseline `:1788-1815`                                                                                            |
| `app.person_identifiers` (`kind = 'linkedin_url'`, `raw_value`, `normalized_value`)                                                  | baseline `:1204-1225`                                                                                            |
| `app.outbox_events.idempotency_key` globally unique                                                                                  | baseline `:2893`                                                                                                 |
| `private.claim_provider_effect` (scope `^provider_effect:[a-z]+$`) / `complete_` / `fail_` / `mark_…_ambiguous` / `release_`         | `20260903022653_provider_effect_store.sql:28-44`                                                                 |
| The `pending → accepted/ambiguous/failed` effect state machine and `ProviderIdempotencyPort`                                         | `packages/domain/src/provider-effect.ts:25`, `packages/application/src/provider-effects.ts:55`                   |
| `ProviderCallError`, `classifyProviderHttpStatus`, `callProviderWithDeadline`, the 30 s search timeout                               | `packages/integrations/src/outreach/execution.ts`                                                                |
| The Instantly adapter shape: injected `fetchApi`, call runner capturing a typed value by closure, `parseResponse`, telemetry buckets | `packages/integrations/src/outreach/instantly/{index,client,telemetry}.ts`; `client.ts:167`                      |
| `SendingInfrastructureCallOutcome<T>` — the value-carrying call outcome                                                              | `packages/application/src/sending-infrastructure-port.ts:33`                                                     |
| The composition root that alone reads a provider key                                                                                 | `apps/workflows/src/lib/sending-infrastructure.ts:35`                                                            |
| `ConnectionCard` / `ConnectionHealth`, the closed `ReasonKey` union, `Product.Settings.connections.*`                                | `apps/web/src/features/settings/components/settings-screen.tsx:64-70,130`, `en.json`                             |
| The singleton policy-row pattern and its reader idiom                                                                                | `app.sending_policy` (renamed at `20260902004107:62`), `private.current_sending_policy()` (`:252`)               |
| The generic outbox dispatcher and registry partition                                                                                 | `packages/contracts/src/outbox-events.ts:266-289`, `apps/workflows/src/inngest/outbox-dispatcher.ts`             |
| `normalizeSuppressionEmail` / `normalizeSuppressionLinkedInUrl`                                                                      | `packages/domain/src/company-suppression.ts:350,405`                                                             |
| `personal-data-canary.ts`, `provider-effect-conformance.ts` in testkit                                                               | `packages/testkit/src/`                                                                                          |
| Inngest `4.18.1` function config: `throttle { limit, period, key, burst }`, `rateLimit`, `concurrency`                               | `apps/workflows/node_modules/inngest/types.d.ts:1645-1680` (pinned in `apps/workflows/package.json:28`)          |

### 1.2 Current implementation and planned work

The baseline contains contact methods, attempts, memberships and provider
connections. It does not implement enrichment. There is no production Crust
adapter, enrichment worker, claim/completion command or live Settings Crust card.
`ContactEnrichmentPort` in `packages/application/src/outreach-ports.ts` is unused
by a workflow. A generic `FakeContactEnrichmentProvider` already exists in
`packages/testkit/src/provider-fakes.ts`; it is not a verified Crust wire fixture.
The operator spike script `scripts/providers/outreach-spikes/crust-probe.mjs`
already exists; the production-config-aware probe described in §3.8 is planned.
No statement here infers hosted rows, credentials or live activity from files.

The implementation must address these checked boundaries:

- `private.record_provider_connection_probe` is currently Instantly-only
  (`20260903045345_instantly_warmup_sync.sql:516`); #5 parametrises it while
  preserving Instantly behavior and the revoked-row refusal.
- `OutreachProvider` currently omits `crust`; its additive union change is needed
  even though the SQL effect-scope regex already accepts `provider_effect:crust`.
- Attempts have no credits, request-id, identity-match, work-generation or
  per-person guard fields. Their non-null connection FK means admitted calls
  require a persisted Crust connection first. No-call failures need no attempt.
- The generic effect executor returns only an external id and completes its
  effect itself. Enrichment needs a completion-delegating sibling; the existing
  Sending executor stays behaviorally unchanged.
- Generic provider failures lose retry/cost metadata, and
  `callProviderWithDeadline` labels an expired pre-dispatch deadline ambiguous.
  Enrichment must distinguish known no-dispatch timeout from a lost answer in
  its own adapter boundary; it must not assume the shared helper does so.
- Publish #1 adds blocked reasons and the `publish` safety-check phase; Publish
  #2 owns normalizers, matching, the initial batch/outbox event and the Members
  read contracts. #4 follows them. No candidate writer is introduced here.

### 1.3 Repository rules

PostgreSQL owns intent, call admission and recovery state. Events and step
results contain identifiers, controlled codes and counts only. The profile URL,
provider response, address normalization and completion write stay inside one
sensitive `step.run`; no address crosses its return boundary. Config alone reads
`CRUSTDATA_API_KEY`; adapter constructors receive an injected key and fetch.
Domain selection/mapping stays framework-free. Protected functions own grants,
RLS, active-Member checks and atomic state transitions. Provider calls are outside
SQL transactions. Every new table/function includes the full database contract:
revision, compatibility floor, Prisma projection, classification, grants and
pgTAP; generated-column total unique indexes avoid PRO-92's partial-unique issue.

## 2. System inventory and ownership

| System                      | Owns                                                                                   | Boundary                                                               |
| --------------------------- | -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| S1 Ledger, work and policy  | Attempt evidence, per-person guard, durable batch generations/work items and call gate | Migration #4, pgTAP 40                                                 |
| S2 Commands                 | Register/claim/complete/fail/halt/retry/recover, with effect settlement                | Migration #4; no provider calls                                        |
| S3 Crust adapter            | Strict outbound projection; bounded parse, metadata and status mapping                 | Integrations implements application ports                              |
| S4 Workers                  | Durable batch fanout and generation-fenced member processing                           | `enrich-publication-v1`, `enrich-campaign-member-v1`                   |
| S5 Connection and Settings  | Parametrized probe, Crust health summary, second shipped ConnectionCard                | Migration #5, pgTAP 41; separate probe step in existing reconciliation |
| S6 Bounce invalidation      | Global contact fact plus membership-scoped bounce application                          | Migration #7, pgTAP 43; application use case called by Sending         |
| S7 Member facet and figures | Enrichment facet implementing Publish's port; full-scope aggregates                    | Migration #7; Publish owns rendering and read coordinator              |
| S8 Operator probe           | Free discovery and explicitly approved single paid lookup                              | Planned `scripts/providers/crustdata-probe.ts`; never scheduled        |

## 3. The systems

### 3.1 S1 — durable state (migration #4)

**Attempt ledger.** Preserve the existing membership/provider/attempt-number and
connection/idempotency unique keys. An attempt represents one admitted possible
provider call, inserted before dispatch; a crash after admission may make actual
billing unknowable. A definite no-call result (reuse, suppression, missing URL,
policy wait, exhausted budget, lifecycle hold or lost fanout) is a work outcome,
not a paid-attempt row. Admitted calls count conservatively in the five-per-member
rolling 24-hour budget; accepting a Retry does not reset it. Terminal attempts
are never reopened.

Add `provider_credits_used numeric null` (finite, nonnegative), bounded
`provider_request_id`, controlled `provider_status`, `identity_match` in
`matched|none|uncertain`, `work_item_id`, `work_generation`, `claim_token`,
`call_admitted_at` and `call_permit_id`. `contact_method_id` already exists and is
written for a hit. `raw_payload_ref` stays null. Add generated `active_person_id`
for `pending|processing` and a total unique index to permit at most one active
attempt per global person. Add closed error-code/coherence checks: active or
succeeded attempts have no error; succeeded alone has identity-match evidence;
failed/dead-lettered attempts have a failure code and completion time; no writer
uses `cancelled`. `ambiguous` is failed/error; exhausted work is recorded on the
work item, without inventing another dead-lettered paid call. Add the non-unique
`(provider, completed_at, id)` success index for the cohort reads and indexes for
person admission time and membership rolling budget. Metadata validation is §5.4.

**Batch work.** Extend Publish's `campaign_publication_batches` with
`enrichment_generation` (initially 0), `enrichment_request_outbox_id`, a closed
dispatch state, generation timestamps, parent recovery count/deadline/delivery
ordinal, and the paired account-level
`enrichment_halt_code`/`enrichment_halted_at`. Add
`app.enrichment_work_items`, unique `(campaign_membership_id, generation)`, with
batch/person identifiers, canonical request-outbox id, publication order,
`state`, `reason_code`, `current_attempt_id`, claim token/lease, `next_eligible_at`,
child dispatch acknowledgement/count/delivery ordinal and
`ambiguity_replacements_used` (0 or 1).
These are durable operational facts, not another provider-attempt ledger.
Declare same-batch/member/person foreign keys and generation coherence checks;
all new identifiers remain UUIDs and no provider input is stored here.

Work states distinguish `queued`, `processing`, `waiting`, `completed`, `miss`,
`blocked`, `held`, and `failed`. `held/role_inactive`, terminal provider failure,
`failed/dispatch_failed`, `failed/ambiguous` and exhausted-budget time are visible.
No age-only rule converts an ordinary pending provider request into failure.
Publication order is `(batch.confirmed_at, batch.id, membership.published_at,
membership.id)`; only the earliest nonterminal work in a Role is callable.
Explicitly held/failed batches stop their own pending work and require Retry;
their later Role batches remain queued rather than overtaking them. A member
already resolved or blocked never gets new work merely because an event replays.

**Call gate.** Add singleton `app.enrichment_call_gate`, owned by #4. It stores
the current permit and work identifiers with their claim token. Acquisition,
expiration and last-release timestamps accompany `next_allowed_at` and the shared
provider `cooldown_until`. It permits one actual
contact-enrich dispatch globally at a time, with at least six seconds between a
previous permit's release/expiry and the next admission. This deliberately
conservative implementation bounds client dispatch starts to ten per minute and
permits one active client dispatch at a time; slow calls reduce throughput. It does
not promise ten calls every minute. No future permit reservation is issued, so
sleeping/retried functions cannot accumulate slots and fire together. All call
paths, including ambiguity replacements, must obtain this gate. A response's
reset updates the shared cooldown before release. Gate-only cleanup never takes
Company, Person or any earlier-ranked lock.

**Policy.** `app.enrichment_policy`, singleton with active reader
`private.current_enrichment_policy()`, stores the following defaults. #4 owns all
of them; no sibling adds another enrichment policy table.

| Value                                                        | Default / interpretation                                                      |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| `reuse_freshness_days`                                       | 90                                                                            |
| `pending_slow_after_minutes`                                 | 15; display signal only                                                       |
| `retry_budget_attempts`, `retry_budget_hours`                | 5, 24; admitted attempts, all generations                                     |
| `attempt_lease_minutes`                                      | 10; abandoned owner threshold, not permission to dispatch twice               |
| `call_spacing_seconds`, `call_permit_seconds`                | 6, 40; permit exceeds the 30-second HTTP deadline                             |
| `person_call_spacing_seconds`                                | 60, including retries and replacements                                        |
| `dispatch_recovery_limit`, `dispatch_recovery_after_minutes` | 2, 15; bounded parent/child re-drive with no processing claim                 |
| `credit_price_minor`, `currency`                             | both null until an effective price is known; never encode credits as currency |
| `updated_by_member_id`, `updated_at`                         | same audit convention as sending policy                                       |

The gate's expiry is a recovery fence, not evidence that a remote service stopped
processing an old request. A stuck admitted call is first settled as ambiguous;
any new call consumes its generation's one replacement allowance and a new paid
attempt. No expired permit is reused or treated as a clean no-call retry. A worker
checks its nonexpired permit immediately before invoking fetch, and aborts no
later than 30 seconds after dispatch and before permit expiry; an expired or
insufficient remaining permit refuses dispatch. Deterministic tests exercise
late scheduling and stale owners. External exactly-once billing is not claimed.

### 3.2 S2 — locks and commands (migration #4)

**Shared lock contract.** Follow alignment's rank order, taking only needed ranks,
never upgrading and never acquiring an earlier rank after a later one:

1. Active Member `FOR SHARE`, for Member commands.
2. Company `FOR SHARE` for enrichment; suppression writers take Company
   `FOR NO KEY UPDATE` immediately. The existing Company row is the safety guard.
3. Role → Role Brain → campaign → publication batch; campaign/batch mutation
   modes are acquired immediately. Enrichment does not re-require a new Brain
   approval or client tick after a valid Publish; it checks current lifecycle.
4. Global `app.people FOR NO KEY UPDATE`, in UUID order.
5. Safety subjects → sending domains/inboxes/ledger → candidacies → contact
   methods → memberships → enrichment work items → call gate → global Crust
   provider connection → enrichment attempts → provider-effect idempotency rows → Sending descendants. Audit and
   outbox inserts last. Skip unused ranks. Existing rows within each table are
   locked in UUID order; the common safety/ledger composite order still applies.

**Engineering clarification — 2026-09-07 (M4/M5).** M4 holds the global Crust
connection from the post-gate proof check through attempt admission and samples
fresh time after its lock. M5 takes only the connection and then audit; it never
takes the gate, batch, Person or other ancestors afterward. The connection lock
serializes admission against billing/revocation, while the final pre-write
freshness check refuses a proof that expires during preceding reads.

IDs may be pre-read only to discover this set; authoritative status, suppression,
selection and ownership predicates are re-read after locking. The Person guard
serializes reuse, all contact upserts, invalidation and Sending's selection check.
Cross-Company invalidation takes Person → contacts → affected memberships only;
it never subsequently acquires Company/Role/campaign. Attempt-before-effect
settlement is retained after these ancestors. A function must derive effect
scope/key from its locked attempt, not accept an unrelated worker-supplied pair.
The policy reader is read-only; administrative policy changes are outside these
transactions. Provider-connection observations/health updates use their own
short transactions and never retain a connection lock while taking ancestor locks.

`private.register_enrichment_work(batch_id, request_outbox_id, generation)` is
worker-only. Initial generation 0 binds only to Publish's canonical persisted
outbox row: the exact key `publication.enrich.requested.v1:<batch_id>`, registered
event/schema, aggregate and Company/Role association must all agree. Migration #4
backfills that pointer where this evidence exists; for later batches the same
initialization runs lazily under the batch lock, because unchanged Publish #2
cannot write columns that do not exist until #4. Missing or conflicting canonical
intent is unavailable and creates no work; a fixture batch is not business intent.
Generation 0 creates pending-member work atomically. Later requests must equal
the current request id/generation and only enumerate the exact work subset already
created by Retry; registration never enlarges that subset. Replay never resets
progress, dispatch counts or ambiguity allowance. Event ids alone prove no
committed Publish. A late event for an older generation is a no-op.

`private.claim_enrichment_attempt(work_item_id, expected_generation,
expected_delivery_ordinal, expected_claim_token, correlation_id)` admits or
resumes work under the locks above. The mandatory delivery ordinal is checked
inside that same transaction before recording a claim or changing recovery
state. A preceding transport acknowledgement is insufficient: recovery may
issue a successor between acknowledgement and admission. This execution
clarification (2026-09-07) preserves the existing delayed-delivery fence without
changing the migration owner or paid-call budget. The command rechecks canonical
intent/generation, batch halt, Company/Role
lifecycle, Role publication order, membership status, Company suppression
(person, normalized LinkedIn URL and stored emails), then fresh verified reuse.
A suppression match blocks with `suppressed`, clears selection and records one
publish-phase safety check. A reuse is selected under Person lock, writes the
membership and a reuse audit without another Company's attempt id, and creates
no attempt. Missing identifiers are visible work failures. Missing connection
configuration is a batch halt. A budget, same-person spacing or call-gate wait
returns `waiting/next_eligible_at` without a new attempt.

Only after all checks may the command reserve the current permit, insert the
next attempt, and claim the derived provider effect in the same transaction.
No provider request runs in it. The sibling executor accepts this atomic claim
result, performs/reconciles outside SQL, then delegates settlement back to the
commands below. Its shared reconciliation rules may be factored with the
existing executor, but Sending's executor signature/behavior is not changed.

**Resume is not an authorization shortcut.** It may inspect/reconcile an existing
effect without spending. Before every fresh network dispatch, including a retry
or replacement after a resumed claim, it reruns all eligibility, suppression,
reuse, rolling-budget and call-permit checks. A still-live same-person attempt
returns a durable wait. After the ten-minute owner lease, inspect the existing
effect with the fixed provider-effect lease parameter (120 seconds); the current
SQL does not store a `lease_seconds` column. An unexpired processing/completed
effect is not freely released. Completion evidence is reconciled; unknowable
results terminalize the old attempt as ambiguous, fence its token and consume
the allowance before admitting a replacement. A second ambiguity in the same
generation stops visibly. No event redelivery or `onFailure` can reset this.

`private.complete_enrichment_attempt(attempt_id, expected_generation,
claim_token, outcome, identity_match, personal_observations, safe_metadata,
correlation_id)` locks ancestors, Person, contacts, member/work, attempt and effect
in order and checks the exact current owner. Attempt/effect/work/membership/contact
writes commit together. Replayed or superseded owners write nothing. If an
unexpected effect state cannot be reconciled, discard addresses and settle the
attempt/work as ambiguous with a controlled informational outcome; never commit
a successful effect separately from its successful attempt. Provider success
against a meanwhile-suppressed membership may retain safe person contact evidence
and paid cost, but never changes the blocked membership back to eligible.

Contact normalization uses the shared suppression normalizer. On first sight,
store every valid personal observation with mapped verification; first-sight
invalid sets `provider_invalid`. A deliverable observation can upgrade risky or
unverified and refresh an existing verified row. A verified row selected anywhere
is not downgraded by a risky/unknown observation; record that observation on the
attempt without refreshing `verified_at`. An invalid observation does not
overwrite an existing row. A bounced row is never resurrected; an existing
provider-invalid row remains invalid in V1. These protections do not manufacture
a fresh verification result.

**Paid completion selects from the current response, not the protected stored
status.** Choose the first provider-order personal observation whose status was
`deliverable` and whose resulting same-person row is verified and noninvalidated.
A stored verified row preserved after a `catch_all`, `unknown` or `invalid`
observation cannot make this attempt a hit. Reuse is the separate freshness path
above. A full-confidence singleton match with a selected row completes
`email_eligible`; otherwise it completes `linkedin_only` with the true miss
reason. Uncertain identity stores no addresses and is excluded from vendor
cohorts. A hit records its contact id on the immutable attempt.

`private.fail_enrichment_attempt(attempt_id, expected_generation, claim_token,
error_code, safe_metadata, correlation_id)` atomically settles attempt/effect,
updates work disposition/next eligible time and releases the permit only for its
current owner. Ambiguity marks the effect ambiguous using its existing protocol;
that effect remains processing until reconciliation/release, not failed by
assumption. Credits/request-id evidence survive failure including malformed
responses. Exhaustion changes work, not the number of billed calls. A stale
`onFailure` can close only the exact generation/token/attempt it owns; if no call
was admitted it records a work failure without synthesizing an attempt.

`private.halt_enrichment_batch(batch_id, expected_generation, error_code,
correlation_id)` records one account-level halt and visible pending-work reasons.
It marks not-yet-admitted queued/waiting siblings held atomically; any admitted
call remains fenced in its current generation until settlement/recovery. Lifecycle
holds use the same rule. A halt never pretends an in-flight call was cancelled.
Connection health is written separately according to §3.5; halting must not
turn missing configuration from disconnected to degraded. Old-generation halt
callbacks are no-ops.

`private.retry_enrichment_batch(actor_pair, batch_id, expected_generation,
idempotency_key, correlation_id)` is the active-Member command. Under the shared
locks, it resolves the canonical request replay **before clearing any halt**,
then checks exact current generation and factual retry eligibility. Advancing the
batch generation requires every still-pending current-generation item to be
failed/held, with no active admitted attempt or current owner awaiting business
settlement. A terminalized, fenced ambiguous attempt may retain its historical
generic effect in processing: its visible possible cost and rolling/replacement
budgets survive, but that historical uncertainty does not permanently prohibit
Member Retry. Otherwise it returns
`retry_after` or unavailable `batch_in_progress`/`recovering` and writes nothing;
ordinary unhalted siblings finish under their existing generation. It advances
the generation, pins and creates work only for those failed/held still-pending members, clears
that generation's halt and appends Publish's existing event atomically with key
`publication.enrich.requested.v1:<batch>:retry:<idempotency_key>`. The event remains
IDs-only; generation is reloaded from its outbox identity. Old retries cannot
clear a newer halt. Successes, true misses and blocked members are untouched;
rolling budgets survive generation changes. Outcomes include `retried`,
`replayed`, `stale_generation`, `retry_after`, `nothing_to_retry`, authorization
and scope refusals. `retryEnrichmentBatchAction` in the Outreach feature carries
batch id, expected generation and fresh idempotency key; Publish owns the button.

`private.recover_enrichment_work` first scans a bounded oldest-first set of due
committed publication batches and their canonical initial/retry outbox evidence,
**including batches with zero registered work items**. Under the batch/generation
locks it performs the same lazy initial binding and registration described above.
It never creates another initial outbox row or guesses intent from pending age.
Persisted parent recovery count/deadline bounds the re-drive; exhaustion records
`dispatch_failed` on the batch and its held/failed pending work for factual Retry.
Missing canonical evidence remains unavailable instead of being manufactured.
The worker then scans the bounded child set, using the same locks and generation
fencing. Each sweep handles at most 100 batches plus 100 work items, with separate
oldest-first cursors so one scope cannot starve the other. It repairs
unacknowledged/no-claim child dispatch up to the stored limit, then persists
`failed/dispatch_failed`; it never infers lost fanout from provider slowness.
Acknowledgement proves only transport acceptance. A parent or child acknowledged but never
claiming before the recovery deadline is also eligible for bounded redispatch;
a durable processing claim moves it to the separate attempt-lease recovery path.
Lifecycle holds become `held/role_inactive`, recoverable only through explicit
Retry after the Role/Company is active. The recovery step is added to existing
`reconcile-provider-v1`; no third enrichment function id or dispatcher lane.

### 3.3 S3 — Crust adapter and wire contract

Reshape the unused port into `packages/application/src/contact-enrichment-port.ts`.
Input is `{ profileUrl }` plus opaque call context/deadline, not person/name/company
identifiers. Use an enrichment-specific typed envelope for **every** result:
accepted value or closed failure, with `{ creditsUsed, requestId, retryAfterMs,
rateRemaining }` metadata. The accepted value distinguishes matched/none/uncertain,
ordered personal observations, and a discarded-business count for `work_only`.
Do not extend unrelated Sending failure behavior merely to transport these fields.
A failure with a billed response retains safe credits/request metadata; absent
credits mean unknown, never zero. No SDK/HTTP library retry is enabled.

Documented API contract checked 2026-09-06:

- Send `POST /person/contact/enrich`, `x-api-version: 2025-11-01`, and exactly
  `{ professional_network_profile_urls: [url], fields: ["contact.personal_emails"] }`.
  Validate one nonempty URL and one projection before dispatch. The response is
  a top-level array with one input-result envelope, then `matches[]` with
  `confidence_score` and `person_data.contact.personal_emails[]` containing
  `{ email, status }`. Validate envelope cardinality, `matched_on` correspondence
  to the requested URL, match discriminator and typed bounded nested arrays.
  Unknown optional provider fields may be ignored only after required structure
  is validated. Do not accept a loose unrelated object. Exactly one match at
  confidence 1 is required for storage/selection. [Crust Contact Enrich](https://docs.crustdata.com/person-docs/contact/enrich).
- `/account/endpoints` reports `endpoints[].status = enabled|disabled`, plus
  `fields.enabled` and `fields.disabled`, not an `enabled` boolean. Contact
  entitlement requires the endpoint and required personal-email/status grants;
  missing/contradictory required fields fail closed. Discovery never substitutes
  sourcing/profile endpoint entitlement. [Crust permissions](https://docs.crustdata.com/general/permissions).
- `x-ratelimit-reset` is seconds until capacity, not a Unix timestamp. Parse a
  finite bounded nonnegative value and translate once to milliseconds plus
  jitter. Current guidance documents HTTP 402 `insufficient_credits` and HTTP 403
  `permission_error`; older contact-guide examples conflate permission and
  credits, so record this discrepancy and use validated status/type mapping,
  never a raw error-message substring. [Crust best practices](https://docs.crustdata.com/openapi-specs/2025-11-01/best-practices).
- Contact's published default is 15 requests/minute, but limits are account-
  specific. Observed effective capacity and reset can tighten the local ten/min
  ceiling; discovery does not justify raising it. Credits may be fractional,
  so finite nonnegative numeric parsing is required. [Rate limits](https://docs.crustdata.com/general/rate-limits), [credits](https://docs.crustdata.com/general/credits).

Map `deliverable → verified`, `catch_all → risky`, `unknown → unverified`,
`invalid → invalid`. A missing/unrecognized status is never deliverable and is
counted as unknown with safe bounded metadata; if the provider omits verification
entirely, the settled verifier decision must be revisited by the owner before
sending, not bypassed by this adapter. Drop all business data at the boundary;
never request/store names, phones or raw payloads. Contract fixtures are
synthetic documented shapes until Phase B produces a sanitized observed fixture.

### 3.4 S4 — workers and event boundaries

Publish #2 alone registers `provena/publication.enrich.requested.v1` in the generic
outbox lane. `recordId` is batch id; company/Role/correlation are validated against
the stored row. `enrich-publication-v1` reloads canonical intent, registers work,
checks the probe outcome and fans out IDs-only member events from durable work.
`provena/campaign-member.enrich.requested.v1` is Inngest-only, not another outbox
registry entry; it carries work id, membership id, generation, source outbox id and
correlation, with event id derived from work/generation/request/delivery ordinal.
`step.sendEvent` followed by dispatch acknowledgement may replay; durable claim
fencing, not Inngest's finite dedupe retention, prevents double spend.

Parent recovery preserves the canonical `outboxEventId` in the existing strict
publication envelope while using a distinct transport event id derived from
batch/generation/request/parent delivery ordinal. The publication schema requires
non-null outbox, Company and Role ids. A transport retry reuses its reserved
ordinal; an intentional parent or child recovery atomically increments its
durable ordinal, which appears in both event id and `step.sendEvent` step id.
Acknowledgements are ordinal-fenced. This makes a 15-minute re-drive a fresh
delivery without another business intent; reusing one event id would be deduped
for 24 hours. A delayed delivery still cannot reset work or bypass generation,
attempt or claim fencing. [Inngest event idempotency](https://www.inngest.com/docs/guides/handling-idempotency).

`enrich-campaign-member-v1` performs one sensitive operation per run/step:
reload/claim or wait, call once under a current permit, persist completion/failure,
return safe ids/codes/counts. Each retry reenters durable admission. Database-returned
waits use `RetryAfterError` or bounded `step.sleep` outside the sensitive result;
waits spend no attempts and carry no profile data. Workflow retry counts are
transport safeguards, not the paid-call or ambiguity budget. A per-Role outer
function concurrency key may reduce contention; global `concurrency: 2` bounds
executing steps only. Optional Inngest `throttle: { limit: 10, period: "1m" }`
bounds starts as an optimization, never the actual-call guarantee. Inngest
explicitly excludes steps/retries from throttling and frees concurrency during
sleep. [Throttling](https://www.inngest.com/docs/guides/throttling), [concurrency](https://www.inngest.com/docs/functions/concurrency).

### 3.5 S5 — probe and Settings (migration #5)

Parametrize `private.record_provider_connection_probe` for `crust` while keeping
Instantly results and grants unchanged. Merge only the caller-owned versioned
observation keys into `config_json`; preserve sibling Sending webhook keys and a
revoked row. Crust keys include credits remaining, endpoint/required-field
entitlement and effective RPM. `private.load_enrichment_connection_summary`
serves active Members. The shared Crust coordinator and the existing Instantly
step are scheduled independently in fifteen-minute `reconcile-provider-v1`.
Crust network observation has its own at-most-ten-second deadline and one durable
admission; it never inherits Instantly's 200-second budget or repeats HTTP under
its eight-retry workflow policy. Only retained, content-free settlement/billing
evidence is retried by the workflow. Either provider can checkpoint while the
other retries. Free calls share discovered provider cooldown information.
If discovery becomes billed, stop its fifteen-minute schedule until a reviewed
daily gate is configured; do not silently incur that charge.

Batch preflight uses this total outcome mapping. A failed probe cannot fall
through into paid calls and cannot be mislabeled a true miss:

| Probe outcome                                                        | Connection                                                  | Batch/work disposition                                   |
| -------------------------------------------------------------------- | ----------------------------------------------------------- | -------------------------------------------------------- |
| No key                                                               | disconnected / provider_not_configured                      | Account halt; no attempt, no network                     |
| Endpoint or required fields disabled                                 | degraded / provider_not_entitled                            | Account halt; no paid call                               |
| Credentials refused / account revoked                                | disconnected / authentication failure, or preserved revoked | Account halt                                             |
| No credits / validated insufficient credits                          | degraded / provider_credits_exhausted                       | Account halt                                             |
| Valid discovery and credits available/unknown                        | connected                                                   | Work may seek call admission                             |
| 429, transient network/5xx, bounded pre-dispatch timeout             | degraded / corresponding closed code                        | Durable bounded retry/backoff; no paid attempt for probe |
| Malformed discovery, other terminal failure, exhausted probe retries | degraded / malformed or retries_exhausted                   | Visible terminal work failure; explicit Retry            |

A recovery probe can improve connection health but does not auto-clear a batch
halt, reset work generations or resume an unarchived Role. A call-level account
failure writes health with this same tone/status mapping. No key remains
`disconnected`; halting is not an unconditional degraded write.

`apps/web/src/features/settings/settings-enrichment-data.ts` reads the protected
summary through the database repository and renders the existing second
`ConnectionCard`, including its degraded-amber/disconnected-red behavior.
`ReasonKey` gains only the required controlled entitlement/credits reasons;
user-facing copy stays in `apps/web/messages/en.json`. No row reads "Not
configured" as a synonym for observed disconnected. Figures remain readable when
health fails independently. No new page, dialog, address list or configuration UI.

**Engineering clarification — 2026-09-07 (CE-06/M5).** Scheduled and parent
preflight discovery share one durable connection lease and cooldown. Each
workflow checkpoints its safe token and canonical request time once. Under the
connection lock, M5 refuses a request older than thirty seconds or more than five
seconds ahead of the database clock, and refuses any request at or below the
latest accepted request-time watermark; equal timestamps do not admit another
call. It retains only that latest token/time, and repeated tokens never admit,
even after lease expiry or cooldown. Stale or skewed requests defer safely,
without inventing an account halt or healthy discovery. A new free
probe owns a 30-second lease around CE-02's at-most-ten-second account read; both
entry points observe a fifteen-minute minimum cooldown, extended by a validated
provider reset. A replay cannot dispatch again. An expired unsettled lease
becomes unknown and clears admission proof; it does not create a permanent
no-recovery state. Healthy settlement requires the exact current token and an
unexpired lease under the connection lock. The strictly validated M4 admission
proof keeps its original observation time and expires within fifteen minutes;
only full CE-02 success creates it. Partial, malformed, failed and billed
observations grant no admission. Safe account observations survive as durable
workflow evidence before settlement retries, so a lost settlement response
reuses the observation rather than repeating network work.

A validated positive usage receipt also invokes a worker-only monotonic billing
latch on the canonical global Crust connection, independent of lease validity.
The receipt contains only the closed CE-02 discovery stage, positive credits and
correlation/connection IDs. `permissions` names the stage that reads
`/account/endpoints?path=/person/contact/enrich`; `credits` reads
`/account/credits`. Neither label adds a provider endpoint. The latch preserves
its first safe receipt, clears admission proof and refuses both parent and
scheduled probes until environment-owned review. It never restores health,
clears a batch hold or grants a new call. There is no issued-token history or
new discovery ledger.

K1 remains exact: a revoked connection row, including every configuration key,
is never overwritten. A late positive billing receipt against that row appends
only a redacted audit and returns revoked. Revocation already blocks all probes.
Environment-owned reactivation must review that late-billing evidence; the
application never reads audits as an admission rule. These are implementation
safety boundaries, not a new operator approval gate for ordinary local work.
The CE-06 source now includes M5 persistence and shared parent/cron composition;
actual fault/browser acceptance remains required.

### 3.6 S6 — bounce invalidation (migration #7)

`private.invalidate_contact_method_for_bounce(contact_method_id,
campaign_membership_id, observed_at, delivery_event_id, correlation_id)` is
worker-only, exposed through `invalidateContactMethodForBounce` and
`ContactInvalidationStore`. Sending calls the application use case after its
persisted hard-bounce observation; soft bounces do not call it.

**Engineering clarification, 2026-09-07 — persisted hard-bounce evidence.** Sending
M12 writes `message_delivery_events.status = 'bounced'` with exact closed
`failure_code = 'hard_bounce'`. M7 reloads that fact and requires its occurrence
time to equal the supplied observation time, an outbound email message, consistent
provider/Company/Role/candidacy/Person/campaign association and a persisted
same-person recipient contact. IDs alone, a soft/unknown/absent marker, inbound
mail or contradictory identity authorize no invalidation. A provisional
conversation may lack a provider thread; no execution, step or copy-version
attribution is required solely to establish an otherwise proven historical
contact fact. Evidence validation does not require the current selected contact:
the independent named-member rules below preserve a newer selection or completed
membership while still invalidating the historical address. M7 and M12 regression
vectors cover every association mismatch, soft/unknown markers, unresolved
step/version, completed/new-selection history, exact replay and successive
own bounces after a shared contact's first invalidation.

Lock Person → contact → all affected memberships in order, across Companies,
without ancestor locks. Validate evidence association and the same-person
membership. Three idempotent operations are separate:

1. Apply the global contact fact: invalidate as `bounce` once; preserve the first
   stored invalidation time on replay. Another provider observation cannot
   resurrect it. The delivery evidence remains Sending-owned.
2. Apply this delivery observation to its named membership: eligible/enrolled
   **and still selecting this exact contact** becomes blocked/email_bounced with
   selection cleared. A bounce from an older enrollment cannot block a newer
   selection. Completed stays completed and returns `already_terminal`; a
   mismatch/conflict is audited, with the global address fact still applied.
3. Block other email-eligible memberships selecting that contact. Other enrolled
   memberships are counted in `untouched_enrolled_count`, not mutated. Their
   later own bounce must still run operation 2 even though operation 1 is already
   applied. No global `already_invalidated` short-circuit is permitted.

Deduplicate the application by `(delivery_event_id, campaign_membership_id,
contact_method_id)` using #7-owned `app.contact_bounce_applications` (unique key,
foreign keys to existing membership/contact/message-delivery rows, controlled
result/counts and timestamps; no PII), inserted after membership
updates under the Person guard. It is an application receipt, not a second
provider-delivery ledger. An exact replay returns its prior result/counts with
no duplicate audit. A different membership or observation is evaluated afresh.
`already_invalidated` describes exact applied replay, never permission to skip a
new membership. No suppressions, other contact rows, automatic alternative,
LinkedIn-only transition or operator task for the expected completed case.

**Implementation decision, 2026-09-07 — the enrollment selection key.** Operation
2 clears the selection, which Publish M1's
`campaign_memberships_bounced_selection_check` requires. The baseline
`sequence_enrollments_membership_contact_fkey` says an email enrollment's address
**is** its membership's current selection — a temporal co-currency rule expressed
as a foreign key, which cannot say "until the member stops being emailable". The
two cannot both hold once a bounce reaches an enrolled member, which is this
slice's core case, so M7 drops that key.

Alternatives considered and why each loses:

| Alternative                                                       | Why it loses                                                                                                                                                                              |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Null the enrollment's `contact_method_id` in the same transaction | Destroys the only record of which address a sequence used, and `sequence_enrollments_contact_method_check` forbids a null address on the email channel                                    |
| A referential action (`set null` / `cascade`)                     | Every action that satisfies the key nulls that same column, so all fail the channel check; and there is no delete to act on, since only the selection changes                             |
| A narrower declarative constraint                                 | PostgreSQL has no conditional foreign key and a CHECK cannot read another table; a trigger would enforce it more weakly than a key and place implicit locks outside the shared lock order |
| Keep the selection and relax M1's check                           | Lets a bounced address stay selected, which is the safety rule itself                                                                                                                     |

Nothing is left unprotected. Address existence and Person ownership stay with
`sequence_enrollments_contact_method_id_fkey`; membership, version, candidacy and
Person coherence stay with `sequence_enrollments_campaign_membership_id_fkey`;
the membership's own selection stays with
`campaign_memberships_selected_contact_method_id_fkey`. Only co-currency lapses,
exactly when the member stops being emailable. M4 already clears a selection this
way for suppression. `campaign_memberships_id_selected_contact_key` was the
dropped key's only consumer and is deliberately retained for Sending's
reassignment work.

What becomes a code responsibility: nothing now stops a future writer from
re-pointing a live enrollment's member at another address without stopping the
enrollment. **Sending #10 owns reassignment and must stop or re-point the
enrollment in the same transaction**, and must not re-add the key without a
reviewed plan for clearing a bounced member's selection. `selection_mismatch`
stays implemented and becomes reachable once that reassignment exists.

### 3.7 S7 — facets and trustworthy figures (migration #7)

`private.load_enrichment_member_facets(member_id uuid, auth_user_id uuid,
campaign_id uuid, page_membership_ids uuid[])` implements
Publish's `CampaignMemberEnrichmentFacetPort`. Return canonical member status,
latest attempt outcome/error/time and counts, identity-match evidence, current
work state/generation/current request-outbox id/reason/next-eligible time, batch halt, slow threshold and
`retryEligibility = { kind: allowed|after|unavailable, expectedGeneration,
reasonCode, retryAfter }`. Factual terminal dispatch or lifecycle work failures
can expose Retry without an attempt. Time-only slowness exposes no Retry.
While unaffected work or an admitted call is still running, the same facet
reports `batch_in_progress` or `recovering`; it supplies a retry time only when
one is actually known. The command repeats that quiescence check under locks.

Publish's database coordinator executes base Members, batches and optional facet
reads sequentially on **one short REPEATABLE READ READ ONLY transaction** and
one transaction-scoped handle. Optional reads use SAVEPOINTs so an unavailable
facet does not erase the base card; implementations must not secretly use another
connection. Return summary envelopes independently of paginated member rows.
Partial/missing facets remain explicitly unavailable. Publish neither computes
failure eligibility from row age nor totals the visible page as the batch total.

**Engineering clarification, 2026-09-07 — bounded detail context.** The still-unimplemented
M7 reader has this single four-argument signature, with no three-argument overload.
It returns one scalar JSONB envelope: `{kind: "available", value: ...}` or
`{kind: "unavailable"}`. The adapter selects the function `as result` and expects
exactly one row containing only that result column, never a set-returning row shape.
The common facet query adds optional `pageMembershipIds`; the enrichment adapter
requires an explicit distinct list of zero to one hundred canonical UUIDs, supplied
only from `base.rows` already loaded in the same protected snapshot. Missing page
context is unavailable, never permission to hydrate all rich member history. SQL
rechecks that every requested membership belongs to the exact campaign. Its response
keeps the full-scope minimum summary members, batch Retry facts and product aggregates
separate from rich `details` covering exactly those page IDs. An empty or out-of-range
page therefore retains complete totals and batch controls. A successful member from
a prior generation may have `currentWork: null`; its latest attempt remains history
and cannot invent a current failure. The parser checks current failure evidence
against work and batch generation, while SQL owns the predicate shared with M7
ordering before LIMIT. No claim token, address, profile or raw provider field crosses
this read boundary. The function-only adapter uses the coordinator's exact executor,
opens no connection and preserves proven serialization/deadlock exceptions for whole-
snapshot retry. The additive query/DTO preparation does not bind the coordinator,
create M7 SQL, alter product ranking or change any migration owner/order.

All figures are derived at read time; no percentage/threshold is stored:

- **Product, full batch/Role:** denominator is published memberships excluding
  blocked/suppressed. Numerator is eligible/enrolled/completed members with their
  selected or recorded historical eligible contact still personal, verified and
  noninvalidated. Include reuse. A late bounce of a completed member removes its
  numerator contribution through the invalidated contact even while membership
  remains completed. Missing history is unavailable, never an invented hit.
- **Vendor, global:** qualifying attempts are Crust succeeded/non-error with
  identity `matched|none`; uncertain and all errors are excluded. First 100 by
  `(completed_at,id)` fixes cohort membership and lock time; latest 100 is rolling.
  No percentage before 100. A hit is outcome `verified_personal` whose recorded
  contact has not bounced. Bounce changes the numerator, never cohort membership
  or denominator. Shared addresses can invalidate several qualifying hits.
- **Credits per verified email:** sum recorded credits on all Crust attempts
  divided by the count of immutable `verified_personal` attempts, per signed G3.
  This denominator is not the bounce-adjusted vendor numerator. Display zero
  denominator as unavailable and show missing-credit count with the known sum;
  missing cost must not read as zero or a complete spend total. Show separate
  errors, ambiguity, uncertain, reuse and non-call work failures. A reused audit
  has membership/actor evidence but no cross-Company paid-attempt id.

### 3.8 S8 — operator probe

The existing spike remains dated evidence. The planned config-aware
`scripts/providers/crustdata-probe.ts` uses public package exports and Phase A's
free account discovery/credits. It reports endpoint **and required-field** status,
safe numeric credits, and header names without secrets or identifying values.
Phase B is at most one operator-chosen synthetic-safe public URL, behind explicit
interactive authorization acknowledging the bounded credit charge. It writes only
a sanitized shape fixture with replacement addresses. It is never CI, a cron,
a web action, a candidate lookup or an implicit architecture-validation step.
Crust entitlement, URL correspondence/canonicalization, actual response/status
shape, billing headers and licence scope remain live-provider verification gates.

## 4. End-to-end and sibling seams

Publish's committed batch/outbox → generation-bound work → durable child fanout →
claim with lifecycle/suppression/reuse → current call permit → one Crust request →
atomic attempt/effect/contact/member/work settlement → Publish facet. A true miss
becomes LinkedIn-only; errors remain pending with a named reason. Sending alone
releases eligible members and rechecks Company safety plus the same Person/contact
under the shared locks. A bounce returns through the Enrichment invalidation use
case; manual export remains Publish's existing action.

Publish owns #1 blocked reasons, #2 normalization/suppression cascade/base reads
and initial outbox, #6 exports and the read coordinator; Enrichment owns #4 work,
policy/gate/commands, #5 probe/Settings, #7 invalidation/facet. Sending #12 consumes
#7 and owns webhook delivery observations. No shared object is created twice.
The suppression replacement chain is Publish #1 → Publish #2 → Sending #11;
Enrichment uses that contract and does not replace it. Future Owner A lifecycle
writers must respect Company-before-Role order. Facet errors cannot mask base
member truth, and a healthy provider connection cannot erase a durable batch halt.

## 5. Retry, failure and privacy details

### 5.1 Closed outcomes and budgets

Attempt errors retain the requirements' closed provider codes. Work disposition
additionally names `dispatch_failed` and waiting/eligibility reasons without
pretending those are provider responses. `identity_uncertain` is a successful
identity observation/miss with `identity_match=uncertain`, not a paid error retry.
`role_inactive`, identifier missing and account-preflight failures can be work-only.

| Outcome                                                    | Behavior                                                                                     |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| 400                                                        | provider_invalid_request; terminal member failure                                            |
| 401                                                        | provider_authentication_failed; batch halt                                                   |
| 402                                                        | provider_credits_exhausted; batch halt                                                       |
| 403                                                        | provider_not_entitled unless validated documented type says otherwise; batch halt            |
| 404 or validated empty result                              | not_found miss; no retry                                                                     |
| 429                                                        | provider_rate_limited; persist reset/cooldown and safe cost; new attempt only after a permit |
| Explicit 5xx / known transport failure before dispatch     | provider_unavailable; bounded backoff                                                        |
| Deadline expires before fetch                              | provider_timeout; no paid attempt if admission did not occur                                 |
| Socket/timeout after dispatch with no authoritative answer | ambiguous; at most one automatic replacement per generation                                  |
| Invalid bounded response schema                            | provider_response_malformed; terminal failure, retain known cost                             |
| Five admitted attempts in rolling 24 hours                 | work retries_exhausted with earliest next eligible time; no sixth row/call                   |

No HTTP library retries within a call. Jitter/backoff and workflow retries never
bypass either budget. Before a wait/retry, persist its reason/time in work; do not
hold SQL row locks across network or `step.sleep`.

### 5.2 Crash and replay proof obligations

Registration, fanout acknowledgement and member processing are independently
replayable. Crash before admission spends no attempt; crash after admission is a
possible paid call and fenced ambiguity, not a free retry. Crash after complete
commit replays the result without calling again. Old generation events and old
completion/failure tokens cannot change current work. Abandoned no-claim children
receive bounded redispatch then visible dispatch failure. A slow active request
uses owner/effect recovery and cannot masquerade as lost fanout. Repeated account
probe success never restarts a halted batch. Explicit Retry replays before clearing
state and cannot retry misses. Two ambiguities exhaust only that generation's
automatic replacement allowance; Member Retry can start a new generation while
retaining the rolling paid-call budget.

### 5.3 Failure isolation

Crust probe/recovery steps catch and persist their own failures so they cannot
retry Instantly work. Settings health and figures, and Publish base/facets, fail
independently. A revoked connection stays revoked. No configuration means zero
provider network requests. An unavailable protected read returns unavailable,
never fake percentages, invented last-check times or fixture contact facts.

### 5.4 Sensitive boundaries

Only `contact_methods` stores provider-returned addresses; temporary URL/response
values exist inside the sensitive step. Raw bodies, errors, business addresses,
names and URLs never enter events, audits, step returns or telemetry.
`provider_request_id` must match a bounded opaque-token allowlist
`[A-Za-z0-9._:-]{1,200}`; unsafe values are dropped. Known per-address statuses are
stored as closed tokens; unknown/unsafe values become `unrecognized` with a
non-sensitive count, not an arbitrary provider string. Safe metadata is validated
again at the SQL boundary. Credits are finite nonnegative numbers; reset/duration
are bounded numbers. `findUnsafeEventValues` and synthetic personal-data canaries
cover both success and failure paths, including malformed billed responses.

## 6. Validation required before implementation is accepted

| Layer                      | Meaningful proof                                                                                                                                                                                                                                                                         |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Domain/adapter             | Singleton array and exact request projection; wrong input association; uncertain/multiple matches; status mapping; protected old verified row cannot turn current catch_all into hit; bounced row never resurrects; numeric cost and reset; all failures retain safe metadata            |
| pgTAP 40                   | Active-pair scope, generation/idempotent retry ordering, budget has no fake rows, cross-Company Person guard, lifecycle/suppression/reuse checks on every admission, atomic effect settlement, durable gate/wait/replacement state, total unique guard and stale-owner refusals          |
| pgTAP 41                   | Parametrized probe preserves all Instantly cases and revoked row; endpoint status/field entitlement; disconnected never overwritten by halt; missing credits and independent health/figure reads                                                                                         |
| pgTAP 43                   | Two enrolled memberships bounce successively after one global invalidation; exact replay vs new observation; completed late bounce; old enrollment/new selection; cross-Company eligible invalidation; facet summaries and G3 denominator                                                |
| Real SQL concurrency tests | Reuse versus invalidation, release versus invalidation, suppression versus admission, simultaneous retries, stale completion after takeover, strict common lock order including triggers; assertion of no deadlocks and no invalid selection                                             |
| Worker/fake clock          | Multiple delayed retries/reset expiry cannot exceed ten actual starts/min or one Role call; expired permits refuse dispatch; no duplicate auto-call after second ambiguity or long-delayed duplicate event; fanout accepted-but-unclaimed recovery; old onFailure cannot kill newer work |
| Effect conformance         | Existing Sending executor unchanged; completion-delegating sibling atomically settles attempt/effect; no PII step result; ambiguity keeps generic effect processing until valid reconciliation                                                                                           |
| Web/accessibility          | Shipped SE1–SE6, counts before/after 100, unknown credits, disconnected reason, controlled Retry generation/time, slow pending without button, base survives facet failure, semantic colors and live-region copy                                                                         |
| Operator gate              | Approved Phase A/optional Phase B rerun, sanitized observed fixture, then explicitly authorized live enrichment batch; no test or review implicitly authorizes this                                                                                                                      |

The final-review recovery cases also cover a published parent with zero registered
work, generation-0 binding for batches created before and after migration #4,
absent/conflicting canonical intent, same-ordinal transport replay versus fresh
ordinal recovery inside Inngest's 24-hour window, and batch Retry racing a queued
sibling or an admitted completion. A terminalized ambiguous effect must not
permanently block Member Retry; a truly active owner must. Assert that replayed
registration cannot enlarge a Retry's pinned subset.

Run repository-required schema compatibility/Prisma/classification/drift checks
when implementation lands, plus appropriate unit/integration/browser checks.
This documentation repair runs formatting, local-link and whitespace checks only;
it does not claim the future SQL or provider behavior has been tested.

## 7. Build order and residual gates

Follow the binding four-wave plan and thirteen-migration sequence unchanged.
Wave 0 builds pure port/mapping/schema/fake/probe code. #4 makes durable work,
ledger/policy/gate and commands coherent after Publish #1/#2; #5 makes the
connection and Settings real; #7 makes invalidation and the facet real. The two
workers, generic event handoff and existing reconciliation extensions complete
the vertical slice against fakes. Worker compatibility floors advance at #4/#7
as alignment specifies. Each migration's table/classification/Prisma/function
obligations land together; one migration in flight per checkout.

Remaining external gates are concrete: Crust enabling the
endpoint and required fields; approved Phase B observation for actual URL/response/
status/billing behavior and per-client licence reuse; controlled live enrichment
proof. The pilot Instantly order and explicit first-real-send authorization are
separate hosted Sending gates. No second vendor, address editor, raw viewer,
profile enrichment, candidate writer or Triage implementation is introduced here.

## Members ordering implementation clarification — 2026-09-07

[The shared ordering contract](../outreach/member-ordering.md) assigns the
existing protected base-reader extensions to PUB-07/M6 and CE-07/M7; SND-16/M13
preserves the composed result. Each database owner sorts before pagination and
retains M2 authorization/snapshot/summary regressions. PUB-09/PUB-11 consume that
order without client re-sorting or unbounded all-Member hydration. This preserves
signed D16 and the thirteen-migration merge order.

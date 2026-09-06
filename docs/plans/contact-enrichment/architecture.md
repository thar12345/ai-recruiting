# Contact enrichment — architecture

| Field                    | Value                                                                                                                                                            |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status                   | `Draft — revision 3, for product-owner and engineering review` (review round 3 applied: D1–D4)                                                                   |
| Owner                    | Tharsihan (Engineer B)                                                                                                                                           |
| Target                   | V1 — PRD §3.4 "Publishing & sending", the enrichment half, as settled in [`requirements.md`](./requirements.md)                                                  |
| Companion documents      | [`requirements.md`](./requirements.md) (Final), [`screens.md`](./screens.md) (Final, rev 3.1)                                                                    |
| Binding alignment        | `docs/plans/outreach/arch-alignment.md` (migration order 4/5/7, pgTAP 39/40/42, shared objects); `docs/plans/outreach/arch-review-enrichment.md` (F1–F14, M1–M9) |
| Sibling seams            | `docs/plans/publish/architecture.md` (batch event, `blocked_reason`, facet ports); Sending's webhook worker (bounce)                                             |
| Verified repository base | `5f00f87b61d2691236bd12d5a27bd71c001c7aee`                                                                                                                       |
| Last verified            | `2026-09-06`                                                                                                                                                     |

This document turns the requirements into an architecture: the systems the slice
is made of, what each owns, the exact contract obligations each carries, and
where the seams fall. It is **not** the delivery plan; that is a separate step
governed by [`docs/plans/README.md`](../README.md) and [`_template.md`](../_template.md).

Every current-state claim below was re-verified against migrations, code or
tests at the base above. Where the requirements' own current-state claims turned
out to be incomplete, §1.3 says so. Every Crust Data fact is **documented, not
observed**, except the Phase A findings in
`docs/plans/outreach/crust-probe-findings.md` (2026-09-06), which are Observed.

**Revision 2** closes the three blockers of the architecture review — crash
recovery of a claimed attempt (F1), value transport through the effect store
(F2), the retry outbox key (F4) — and the alignment note's rulings: migration
order and pgTAP numbers, this slice's ownership of `app.enrichment_policy`,
per-member functions with Inngest `throttle` as the rate limit, the
shared-row downgrade rule, and the reuse audit's payload.

---

## 1. The verified starting position

### 1.1 What already exists and is reused unchanged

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
| Inngest `4.18.1` function config: `throttle { limit, period, key, burst }`, `rateLimit`, `concurrency`                               | `node_modules/inngest/types.d.ts:1645-1680` (pinned in `apps/workflows/package.json:28`)                         |

### 1.2 What is genuinely absent

- No row has ever been written to `enrichment_attempts` or, outside the seed,
  `contact_methods`. No `provider_connections` row exists for `crust`.
- No Crust Data client, schema, mapping, fake or fixture exists anywhere in
  `packages/`, `apps/` or `scripts/`. `CRUSTDATA_API_KEY` is not in
  `.env.example` nor in `packages/config/src/internal/runtime-env.ts`.
- `ContactEnrichmentPort` (`packages/application/src/outreach-ports.ts:207-256`)
  is a declared shape with no implementation and no caller.
- No worker consumes `provena/publication.enrich.requested.v1`; Publish
  registers it in its migration 2 (alignment §1). No `enrichment_policy` table.
- No protected function claims, completes, fails or reads an enrichment
  attempt; nothing invalidates a contact method.

### 1.3 Corrections to the requirements' current-state claims

The requirements are authority on **intended behaviour**. Six of their
current-state assumptions need adjusting before anything is built on them.

1. **`private.record_provider_connection_probe` is Instantly-only.** It raises
   `22023` for any `p_provider` other than `'instantly'` and hard-codes the
   display name (`20260903045345_instantly_warmup_sync.sql:516-560`);
   `load_sending_connection_summary` answers only `'instantly'`
   (`20260904060000:36`). Requirements K1's "copy the Instantly pattern" is a
   migration that **parametrises** the probe, not a call to it. §3.5.
2. **`OutreachProvider` has no `crust`.** `ProviderEffectFingerprint.provider`
   is `"heyreach" | "instantly" | "slack"` (`provider-effect.ts:16`), so the
   effect keying in requirements B10 needs the domain union widened. The SQL
   check admits `provider_effect:crust` already; only the TypeScript type binds.
3. **`enrichment_attempts` cannot hold what E2/E8 require.** No credits column,
   no request-id column, no `error_code` check, no identity-match column, no
   per-person in-flight guard, no index for the figures. All additive (§3.1).
   `raw_payload_ref` exists and stays null. `contact_method_id` exists and
   **must be written** (review M6) or the bounce-aware hit rate cannot be
   computed.
4. **An attempt row cannot exist without a connection row.**
   `provider_connection_id` is `not null` with a composite FK to
   `provider_connections (id, provider)`. So "fails closed as
   `provider_not_configured` before any network call" (K2) must first ensure a
   `crust` row exists — which is what the probe upsert does when it writes
   `disconnected` / `provider_not_configured`. The batch function's first step
   records a probe. §5.2.
5. **Two seams depend on Publish's migration 1 landing first.**
   `contact_safety_checks_phase_check` allows only `surface` and `send`
   (baseline `:1808`); requirements A5 writes a `publish` row. And
   `apply_company_suppression` sets `blocked` without a reason
   (`20260831213321:258-266`). Both are Publish's `member_blocked_reason`
   migration (alignment §1, #1); this slice's first migration is #4.
6. **`ContactEnrichmentPort` says the wrong things.** Its request carries
   `personId` and `providerPersonId`, which V1-OUT-59 forbids sending; its
   outcome union has no value slot (`ProviderCallOutcome` is
   `accepted{externalId} | rejected | ambiguous`, `outreach-ports.ts:49`); its
   comment describes profile enrichment's Tier-1 rule. The port is reshaped on
   `SendingInfrastructureCallOutcome<T>` (§3.3), not implemented as is.

### 1.4 The enforced repository rules that shape this design most

- **Adapters never read configuration.** `pnpm lint:environment` forbids
  `process.env` outside `packages/config`; the key reaches the adapter only
  through the composition root. The operator probe script (§3.8) reads through
  `@provena/config` too.
- **`packages/domain` has no dependencies.** Status mapping, selection, the
  closed code list and the downgrade rule are pure functions there.
- **Whole sensitive operation in one `step.run`.** The URL sent, the addresses
  returned and the completion write happen inside one step whose return value is
  a code. With per-member functions (§5) that is one step per run.
- **The provider effect executor carries no value** (`perform` returns an
  `externalId` only). The addresses are captured by closure inside `perform`,
  exactly as the Instantly call runner does, and the attempt's completion and
  the effect's completion are **one SQL transaction** (§3.2) so no crash window
  separates them.
- **Prisma partial-index hazard (PRO-92).** The in-flight-per-person guard is
  a generated column plus a total unique index, as `campaign_copy_drafts` does.
- **Inngest `retries` are per step and `concurrency` does not hold a slot for
  a sleeping run.** So a single long batch run cannot be a rate limiter, and a
  per-step retry count cannot be the 5-in-24-hours budget. The rate limit is
  `throttle` on a per-member function; the budget is arithmetic in `claim_`.
- **The database CI job fails on any working-tree change.** Probe fixtures are
  checked in, never generated during a gate.

---

## 2. System inventory

| #   | System                           | Single responsibility                                                                                                                               | Boundary                                                                                    |
| --- | -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| S1  | **Ledger and policy**            | Own the additive schema: attempt evidence columns, identity match, the in-flight guard, the figures index, the batch halt, `app.enrichment_policy`. | Migration #4. Writes nothing itself.                                                        |
| S2  | **Enrichment commands**          | Claim (or resume) one attempt; complete it together with its effect; fail it; reuse before paying; block on the re-check; halt and retry a batch.   | `private.*` over S1's tables and `campaign_memberships`. No provider.                       |
| S3  | **Crust contact-enrich adapter** | Turn one profile URL into a closed outcome — addresses with statuses, a miss, or a classified error — over the documented API.                      | `packages/integrations/src/outreach/crustdata/`. Injected key, transport, clock, telemetry. |
| S4  | **The workers**                  | `enrich-publication-v1` fans a batch out; `enrich-campaign-member-v1` does one member under `throttle`, retrying within the budget.                 | The only callers of S3's enrich operation.                                                  |
| S5  | **Connection probe and card**    | Keep the `crust` connection row true every fifteen minutes; serve the Settings card and the hit-rate figures.                                       | A separate step inside `reconcile-provider-v1`; migration #5; one web read.                 |
| S6  | **Address invalidation**         | The one command Sending calls on a hard bounce.                                                                                                     | Migration #7; `invalidateContactMethodForBounce` use case over `ContactInvalidationStore`.  |
| S7  | **Member facet read**            | Implement Publish's `CampaignMemberEnrichmentFacetPort` with `load_enrichment_member_facets`.                                                       | Migration #7; one web read. Renders nothing.                                                |
| S8  | **Entitlement probe script**     | The operator-run, approved, bounded probe of V1-OUT-63 / §4·H.                                                                                      | `scripts/providers/crustdata-probe.ts`. Never scheduled.                                    |

---

## 3. The systems

### 3.1 — S1 · Ledger and policy (migration #4, `contact_enrichment_ledger`, pgTAP 39)

#### Invariants

| Id  | Invariant                                                                                           | Where enforced                                                                                                                                                                                                                                                                |
| --- | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| I1  | One attempt row per provider call; a terminal attempt is never reopened (E1, E6)                    | existing unique `(membership, provider, attempt_number)`; `complete_`/`fail_` refuse a terminal row                                                                                                                                                                           |
| I2  | An attempt never holds an address, URL or name (E7)                                                 | column set; pgTAP scans every column of every attempt and audit row for `@`                                                                                                                                                                                                   |
| I3  | At most one in-flight attempt per person across all Roles and Companies (E5)                        | **new** generated `active_person_id` + total unique index                                                                                                                                                                                                                     |
| I4  | Error codes are a closed list, enforced twice; only terminal failures carry one (B4, review F9, N1) | **new** `error_code` check and two coherence checks: `(status in ('pending','processing','succeeded')) = (error_code is null)` and `(status = 'succeeded') = (identity_match is not null)`; `cancelled` is forbidden (`status <> 'cancelled'`) — nothing writes it; TS mirror |
| I5  | Credits recorded as credits; money only from a stored price (E2, E9)                                | **new** `provider_credits_used`; the cost pair filled only when `credit_price_minor` is set                                                                                                                                                                                   |
| I6  | A selected contact method is `personal` + `verified` + not invalidated (V1-OUT-56)                  | `complete_` selects only such rows; `invalidate_` clears selection; pgTAP both ways                                                                                                                                                                                           |
| I7  | An account-level halt is a batch fact, not a fake attempt per member (B9)                           | **new** `enrichment_halt_code` / `enrichment_halted_at` on `campaign_publication_batches`                                                                                                                                                                                     |
| I8  | Policy values are rows, not constants (E1, E9, E15)                                                 | **new** singleton `app.enrichment_policy`, this slice's (alignment §2)                                                                                                                                                                                                        |
| I9  | A shared `contact_methods` row is never downgraded under a member that selects it (review F6)       | the downgrade rule in `complete_` (§3.2), pure decision in `packages/domain`                                                                                                                                                                                                  |

#### Persistence: the exact schema change

**`app.enrichment_attempts` — add:**

| Column                  | Type                                                                                                                                                                                                   | Notes                                                                                                                                                                                                        |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `provider_credits_used` | `integer null`                                                                                                                                                                                         | check `>= 0`; from `X-Credits-Used` (E2)                                                                                                                                                                     |
| `provider_request_id`   | `text null`                                                                                                                                                                                            | from `x-request-id` (E8); ≤ 200 chars                                                                                                                                                                        |
| `provider_status`       | `text null`                                                                                                                                                                                            | the raw per-address status of the selected — or, on a downgrade refusal, the observed — address; never an address                                                                                            |
| `identity_match`        | `text null`                                                                                                                                                                                            | check in `('matched', 'none', 'uncertain')`; set on every `succeeded` row (review F9); `uncertain` is the G3 count                                                                                           |
| `active_person_id`      | `uuid generated always as (case when status in ('pending','processing') then person_id end) stored`                                                                                                    | I3; `unique (active_person_id)` — total index, PRO-92                                                                                                                                                        |
| `error_code` **check**  | —                                                                                                                                                                                                      | `error_code is null or error_code in (…the fourteen codes of requirements B4…)`; plus the two I4 coherence checks — a `pending`/`processing` row carries no code, so the first `claim_` insert is legal (N1) |
| **index**               | `btree (provider, completed_at, id) where status = 'succeeded'` — partial **non-unique**; PRO-92 concerned partial _unique_ indexes, and `pnpm db:drift` is confirmed against the predicate in #4's PR | the two hundred-row windows of §3.7 (review F9)                                                                                                                                                              |

`status` stays `app.work_status`. An ambiguous call is stored as `failed` with
`error_code = 'ambiguous'`; `dead_lettered` is used for `retries_exhausted`.
`contact_method_id` is written by `complete_` (review M6).

**`app.campaign_publication_batches` — add** (Publish's table; halt semantics
this slice's — alignment §1): `enrichment_halt_code text null` (account-level
codes only, checked) and `enrichment_halted_at timestamptz null`, paired. This
migration is Enrichment's and revision-bumped; the Prisma model and
`production-classification.json` entry for Publish's table are updated in the
same PR (review F13).

**`app.contact_methods` — no column change.** `normalized_value` is produced by
`normalizeSuppressionEmail` (F5) — a rule, not DDL.

**`app.enrichment_policy` — new singleton**, on the `sending_policy` pattern
(`id boolean default true` primary key with `check (id)`), with a reader
`private.current_enrichment_policy()`:

| Column                               | Default | Meaning                                                           |
| ------------------------------------ | ------- | ----------------------------------------------------------------- |
| `reuse_freshness_days`               | 90      | E1                                                                |
| `pending_slow_after_minutes`         | 15      | P8/E15; returned on the facet for Publish's row (alignment §2)    |
| `retry_budget_attempts`              | 5       | B6                                                                |
| `retry_budget_hours`                 | 24      | B6                                                                |
| `attempt_lease_minutes`              | 10      | after which a `processing` attempt is abandoned (§3.2, review F1) |
| `credit_price_minor` + `currency`    | null    | E9; both null or both set; ISO currency check                     |
| `updated_by_member_id`, `updated_at` |         | as the precedent                                                  |

Pacing is **not** a policy column: Inngest function config is static at
registration, so the throttle limit is a code constant (§5.2, open question 4).

**Code in the same PR:** `OutreachProvider` gains `"crust"`;
`packages/domain/src/contact-enrichment.ts` (status mapping, selection,
identity rule, closed codes, `isRetryableEnrichmentCode`, `reuseIsFresh`,
`decideContactMethodUpsert` — the downgrade rule); `enrichmentErrorCodes` TS
mirror.

#### Contract obligations the migration carries

O1–O19 as campaign-sequences `architecture.md` §3.1 records them, with these
specifics for #4: O3/O4/O10/O13 once (`enrichment_policy`); O7 bumps
`MAX_SCHEMA_REVISION` and `WORKER_MIN_SCHEMA_REVISION` (alignment §1: worker
floor moves at 4, 7, 12); O8/O9; O11 none (the generated column is not a
trigger); O14 the policy model, the attempt columns, and Publish's batch model
(halt pair); O15 one entry; O16 `docs/DATABASE_ARCHITECTURE.md` §5 and the
metrics row; O18 the seed (`seedPerson` writes `contact_methods` through the
shared normaliser) and `apps/web/e2e/outreach-fixture.ts` (a `crust`
connection row); O19 the `EnrichmentStore` port and repository. pgTAP **39**.
**One migration in flight at a time**, and Publish's #1 and #2 precede this.

### 3.2 — S2 · Enrichment commands (migration #4)

All `security definer set search_path = ''`, refusals as named outcome rows,
worker-only unless stated. Signatures are sketches.

```
private.claim_enrichment_attempt(
  p_campaign_membership_id uuid, p_correlation_id uuid
) returns table (
  outcome text, attempt_id uuid, attempt_number integer,
  provider_connection_id uuid, idempotency_key text,
  profile_url text, membership_status text
)
```

One transaction, in this order:

1. Lock the membership `for update`. No `crust` connection row →
   `provider_not_configured` (no attempt row; §1.3 item 4). Role archived or
   Company inactive → `role_inactive`; **campaign archived** → `campaign_archived`
   (review F10) — both spend nothing and leave the member pending.
2. Batch halt pair set → `batch_halted` (no call; the member reads the batch's
   code).
3. Status not `pending_enrichment` → `skipped_not_pending` with the status.
4. **Resume (review F1).** A `processing` attempt already exists for **this
   membership** → return `resumed` with that attempt id, its idempotency key and
   the URL. No new row; the effect store's lease decides what happens next (§5.3).
5. **Suppression re-check.** Calls **Publish's `private.find_person_suppression`**
   (migration #2, ungranted, callable from inside a `security definer` body)
   with the person's identifiers normalised by **Publish's SQL normal form** —
   `private.normalize_linkedin_url` over `person_identifiers.raw_value` and
   `private.normalize_email` over every `contact_methods.value` — plus the
   person-id match; this slice re-ports nothing (alignment §2, drift 3).
   `checked_identifier_hashes_json` is `[{kind, sha256}]` computed in SQL with
   `extensions.digest(normalised, 'sha256')`, unkeyed — Publish's convention,
   with no TypeScript helper; pgTAP 39 pins the same fixture vectors as 37
   (alignment drift 2). A hit writes `blocked` / `suppressed`, one
   `contact_safety_checks` row (`phase = 'publish'`, `outcome = 'blocked'`),
   returns `blocked`; a pass writes the row as `allowed`.
6. **Reuse.** A `contact_methods` row for the person with `personal`,
   `verified`, `invalidated_at is null`, `verified_at >= now() - reuse_freshness_days`
   → select it, `email_eligible`, `enrichment_completed_at`; audit
   `campaign_member.enrichment_reused` whose payload is **membership id, contact
   method id and a `verified_at` age bucket only** — never the sourcing attempt
   id nor another Company's membership id (review F8); return `reused`.
7. **In-flight guard, fenced by the effect row (review N2).** A `processing`
   attempt X for the same person on **another membership**: if X's
   `requested_at` is within `attempt_lease_minutes` → `in_flight`. The lease is
   measured from `requested_at`, not from the last resume, so a run that
   legitimately resumed X at minute nine can be taken over at minute ten
   mid-call (review D3) — bounded at one extra call and self-healing through
   `taken_over`; a `lease_renewed_at` refreshed on `resumed` would remove even
   that and is left as an optional refinement. If older,
   the takeover proceeds **only if** X has no `idempotency_records` effect row,
   or its effect row is not `completed` and its lease
   (`started_at + lease_seconds`) has lapsed; otherwise still `in_flight`. A
   permitted takeover marks X `failed` / `ambiguous` (its own effect is left to
   expire) and continues; the audit `campaign_member.enrichment_failed` it
   writes carries **X's membership and attempt ids only**, never the taker's
   (review F8). The bound is stated plainly: X's owner, if alive with a stalled
   database write, may still finish one Crust call — two paid calls for one
   person, at most — and its late `complete_`/`fail_` then answers
   `taken_over` (below) rather than writing.
8. **Budget.** Attempts for this membership within `retry_budget_hours` ≥
   `retry_budget_attempts` → write a `dead_lettered` attempt with
   `retries_exhausted` and return it.
9. Insert the attempt as `processing`, `attempt_number = max + 1`,
   `idempotency_key = 'enrich:' || membership || ':' || attempt_number`; return
   `claimed` with the primary LinkedIn `raw_value` as `profile_url` — the one
   place a URL leaves the database, inside the step.

```
private.complete_enrichment_attempt(
  p_attempt_id uuid, p_effect_scope text, p_effect_idempotency_key text,
  p_outcome text, p_identity_match text, p_addresses jsonb,
  p_provider_credits_used integer, p_provider_request_id text,
  p_correlation_id uuid
) returns table (outcome text, contact_method_id uuid, membership_status text)
```

**One transaction completes both the attempt and its provider effect** (review
F2), **in this order** (review N4): lock and check the attempt first — a
terminal attempt returns `already_completed` (or `taken_over` when it was
failed by step 7's takeover) **with no write of any kind**; then read the
effect row's state and, only if it is `processing`, call the effect store's
completion logic for `(p_effect_scope, p_effect_idempotency_key)` with
`external_id = p_provider_request_id` — the `*_provider_effect` functions raise
`55000` on any other state (`provider_effect_store.sql:153-157`), so a
non-`processing` effect is never called into; then finish the attempt. **The
attempt write never depends on the effect write** (review D1): when the effect
row is not `processing` — reachable only through the hand-edited-row backstop,
since a `mark_ambiguous` leaves the row `processing`
(`provider_effect_store.sql:99-100`) — the attempt is still terminalised, as
`failed` / `ambiguous` with the addresses discarded, and the informational
outcome `effect_not_processing` is returned; the worker treats it exactly as
`ambiguous` (E6 re-attempt). A refusal can therefore never commit the effect
alone, and an attempt can never be left `processing` behind a dead effect.
`p_addresses` is
`[{ email, providerStatus, verification }]`, personal only (the adapter dropped
business ones, C2). For each address, `decideContactMethodUpsert` decides
(review F6, M7):

| Existing row                                        | Observation            | Write                                                                                                                                                                                                 |
| --------------------------------------------------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| none                                                | any                    | insert with the observed status; `verified` sets `verified_at = now()`; `invalid` sets `invalidated_at = now()`, `invalid_reason = 'provider_invalid'`; `risky`/`unverified` leave `verified_at` null |
| `unverified` / `risky`                              | `verified`             | upgrade: `verified`, `verified_at = now()`, `invalidated_at` null                                                                                                                                     |
| `verified`, not selected by any membership          | `risky` / `unverified` | downgrade: status, `verified_at = null`; `last_seen_at` refreshed                                                                                                                                     |
| `verified`, **selected by any membership anywhere** | `risky` / `unverified` | **row untouched**; the observation is recorded on this attempt's `provider_status`; `last_seen_at` refreshed (I9)                                                                                     |
| `verified`, selected anywhere or not                | `verified`             | refresh `verified_at`, `last_seen_at` — a refresh is never a downgrade, so selection does not matter here                                                                                             |
| `risky` ↔ `unverified`                              | the other              | lateral move: status refreshed, `verified_at` stays null, `last_seen_at` refreshed                                                                                                                    |
| any                                                 | `invalid`              | **row untouched** — `invalid` is written only by a bounce (D7) or on first sight; recorded on `provider_status`. `invalid_reason` has no check constraint, so `'provider_invalid'` is legal           |
| `invalid` (bounced)                                 | any                    | untouched; never resurrected by a provider observation                                                                                                                                                |

Then select the **first `verified`** in provider order among rows that are
`personal` + `verified` + not invalidated after the upsert (C3); with one →
`email_eligible`, `selected_contact_method_id`, `enrichment_completed_at`,
`contact_method_id` on the attempt (M6); without → `linkedin_only`,
`linkedin_only_at`, `enrichment_completed_at`. Attempt → `succeeded`,
`completed_at`, credits, request id, `identity_match`, `provider_status`.
`identity_uncertain` arrives as `p_outcome = 'not_found'`,
`p_identity_match = 'uncertain'`. Outcomes: `completed`, `already_completed`
(replay: attempt already terminal — no write), `taken_over` (the attempt was
failed by another membership's takeover — no write; the worker re-claims and
gets `in_flight`, `reused`, or `claimed` within the budget), `effect_not_processing`
(attempt terminalised as `failed` / `ambiguous`, addresses discarded, effect
untouched — D1), `not_found`, `membership_not_pending` (blocked meanwhile: attempt and addresses
still written, membership left as suppression wrote it). Audit
`campaign_member.enrichment_completed`.

```
private.fail_enrichment_attempt(
  p_attempt_id uuid, p_effect_scope text, p_effect_idempotency_key text,
  p_error_code text, p_correlation_id uuid
) returns table (outcome text, retry_allowed boolean)
```

Same transaction as the effect's `fail` (or `mark_ambiguous` when
`p_error_code = 'ambiguous'`), in the same order as `complete_`: attempt
first — terminal → `already_terminal` or `taken_over`, no write — then the
effect only if it is `processing`; otherwise the attempt is still failed and
`effect_not_processing` is returned as information (D1). A double
`mark_ambiguous` is **not** that case: a marked row stays `processing`, so the
second mark simply succeeds (N4, corrected in round 3). Attempt → `failed`, or
`dead_lettered` when the budget is spent; membership untouched.
`retry_allowed` is the budget arithmetic. Audit `campaign_member.enrichment_failed`.

```
private.halt_enrichment_batch(p_publication_batch_id uuid, p_error_code text, p_correlation_id uuid)
  returns table (outcome text, pending_member_count integer)
```

Sets the halt pair for an account-level code and marks the `crust` connection
row `degraded` with the same code (K6) in the same transaction. Outcomes
`halted`, `already_halted`, `not_found`.

```
private.retry_enrichment_batch(
  p_actor_member_id uuid, p_actor_auth_user_id uuid,
  p_publication_batch_id uuid, p_idempotency_key uuid, p_correlation_id uuid
) returns table (outcome text, outbox_event_id uuid, pending_member_count integer)
```

**Web (`provena_web`).** Active-pair check; `role_not_found`; clears the halt
pair; appends one outbox row re-emitting Publish's
`provena/publication.enrich.requested.v1` with `recordId` = the batch id and
**its own key** `'publication.enrich.requested.v1:' || batch_id || ':retry:' || p_idempotency_key`
(review F4/M5; Publish's own row is `…:' || batch_id`); audit
`campaign_member.enrichment_retried`. Outcomes `retried`, `nothing_to_retry`,
`replayed`, `actor_forbidden`, `role_not_found`. Exposed to the web as
`retryEnrichmentBatchAction` in `apps/web/src/features/outreach/enrichment-actions.ts`,
imported by Publish's batch summary (alignment §2, §5 item 6).

Grants: `claim_`, `complete_`, `fail_`, `halt_`, `dead_letter_enrichment_member`
to `provena_worker`; `retry_` to `provena_web`.

### 3.3 — S3 · The Crust contact-enrich adapter

**Location.** `packages/integrations/src/outreach/crustdata/` with subpath
export `./outreach/crustdata`. The one shared Crust client module (E11):
`client.ts` and `account.ts` are shared with sourcing's future `search.ts` /
`profile-enrich.ts` (Owner A); `contact-enrich.ts`, the contact section of
`schemas.ts`, and `mapping.ts` are this slice's.

**Port, reshaped** (`packages/application/src/contact-enrichment-port.ts`; the
declaration leaves `outreach-ports.ts` — alignment §2), typed on the existing
value-carrying outcome (review M1):

```ts
type ContactEnrichmentRequest = Readonly<{ profileUrl: string }>;
type PersonalAddress = Readonly<{
  email: string; // server-side only; never leaves the step
  providerStatus: string; // raw, for provenance
  verification: "verified" | "risky" | "unverified" | "invalid";
}>;
type ContactEnrichmentValue = Readonly<{
  identityMatch: "matched" | "none" | "uncertain";
  matchCount: number;
  addresses: readonly PersonalAddress[]; // empty unless matched
  creditsUsed: number | null;
  providerRequestId: string | null;
}>;
interface ContactEnrichmentPort {
  readonly provider: "crust";
  enrich(
    request: ContactEnrichmentRequest,
    context: ProviderCallContext,
  ): Promise<SendingInfrastructureCallOutcome<ContactEnrichmentValue>>;
}
interface CrustAccountProbePort {
  probe(context: ProviderCallContext): Promise<
    SendingInfrastructureCallOutcome<{
      contactEnrichEnabled: boolean;
      contactEnrichRpm: number | null;
      creditsRemaining: number | null;
    }>
  >;
}
```

`unavailableContactEnrichment` is the null-key sentinel, on the OpenAI pattern.

**Client (`client.ts`).** Base `https://api.crustdata.com`, `Authorization:
Bearer`, `x-api-version: 2025-11-01`, injected `fetchApi`; every call through
`callProviderWithDeadline` with `searchProviderTimeoutMs` (30 s); reads
`x-ratelimit-remaining/reset`, `x-request-id` and `X-Credits-Used` into the
outcome and the telemetry buckets — never a body.

**Schemas (`schemas.ts`).** Outbound strict:
`{ profile_url: [url], fields: ["contact.personal_emails"] }`. Inbound
`z.looseObject`, requiring only the discriminators: `matched_on`, `match_type`,
`matches[]` with `confidence_score` and
`person_data.contact.personal_emails[]{ email, status, last_updated? }`. The
`status` field is Observed present in the account's schema (probe A); its
**values** are documented only. A `business_emails` array, if present, is
parsed to a count and dropped. Account schemas: `endpoints[]{ path, enabled,
effective_rate_limit_rpm }`, `account.credits`. A contract-fixture test fails
loudly when a probe B fixture is added without the mapping being re-verified
(review F14).

**Mapping (`mapping.ts`, calling `packages/domain`).**
`deliverable → verified`, `catch_all → risky`, `unknown → unverified`,
`invalid → invalid`, anything else → `unverified` + tally (C1). Identity: one
match at `confidence_score === 1` → `matched`; zero → `none`; otherwise
`uncertain` (C4). HTTP: `400 → provider_invalid_request`,
`401 → provider_authentication_failed`, `402 → provider_credits_exhausted`,
`403 → provider_not_entitled`, `404` and an empty `200` → `accepted` with
`identityMatch: "none"`, `429 → provider_rate_limited` with `retryAfterMs`
from the reset header, `5xx`/network → `provider_unavailable`, deadline before
send → `provider_timeout`, deadline after send → thrown untouched so the
effect executor records `ambiguous` — the `withProviderCall` contract.

**Telemetry.** Buckets only: status class, duration bucket, credits used,
rate remaining, request-id present; correlation id; never the URL.

**Fakes.** `packages/testkit/src/contact-enrichment-fakes.ts`: an in-memory
port scripted per URL with `matched` / `none` / `uncertain` / each error code /
`ambiguous`; recorded-fixture specs feed `fetchApi` from
`packages/integrations/test/fixtures/crustdata/` (probe A today; probe B when it
runs).

### 3.4 — S4 · The workers

Two functions in `apps/workflows/src/inngest/`, registered in
`route.ts#createHandlers` with the port from a new
`apps/workflows/src/lib/contact-enrichment.ts` composition root
(`config.crustdataApiKey === undefined ? null : createCrustdataContactEnrichment(…)`).
Detail in §5.

### 3.5 — S5 · Connection probe and the Settings card (migration #5, `provider_connection_probe_crust`, pgTAP 40)

**Migration.** `private.record_provider_connection_probe` gains `'crust'`
beside `'instantly'` (display name by case; Instantly behaviour byte-identical,
its existing pgTAP kept) and an optional `p_observed_json jsonb` merged into
`config_json` as
`{ "schema_version": 1, "credits_remaining": n, "contact_enrich_enabled": bool, "contact_enrich_rpm": n }`.
Sending later stores its webhook state in the same `config_json` shape, never
in `status` (alignment §5 item 4). `private.load_enrichment_connection_summary`
(web) lands here too.

**Probe.** A **separate `step.run("probe-crust")`** inside `reconcile-provider-v1`'s
fifteen-minute run, with its own try/catch that never throws (review F11 — it
must not inherit Instantly's `retries: 8` or consume the 200 s budget): with a
port, `CrustAccountProbePort.probe` → `record_provider_connection_probe('crust',
'connected' | 'degraded', code, observed)`; discovery showing the endpoint
disabled records `degraded` / `provider_not_entitled` (screens SE3; requirements
K4 gains that code); without a key, `disconnected` / `provider_not_configured`.
The call is free (probe A: no `X-Credits-Used`); if it ever bills, the step
drops to a daily gate on `last_health_check_at`.

**Read.** `load_enrichment_connection_summary(actor pair)` → connection status
/ last check / error / credits remaining, then the figures (§3.7). Loader
`apps/web/src/features/settings/settings-enrichment-data.ts` →
`packages/database/src/enrichment-connection-repository.ts`; a second
`ConnectionCard` per screens §A. The closed `ReasonKey` union gains
`reasons.notEntitled` and `reasons.creditsExhausted`, with the two `en.json`
strings, and `reasonKeys` maps `provider_not_entitled` and
`provider_credits_exhausted` onto them (review M9).

### 3.6 — S6 · Address invalidation (migration #7, `contact_invalidation`, pgTAP 42)

```
private.invalidate_contact_method_for_bounce(
  p_contact_method_id uuid, p_campaign_membership_id uuid,
  p_observed_at timestamptz, p_delivery_event_id uuid, p_correlation_id uuid
) returns table (outcome text, blocked_member_count integer, untouched_enrolled_count integer)
```

Worker-only. One transaction, requirements §4·L verbatim: the row → `invalid`,
`invalidated_at = p_observed_at`, `invalid_reason = 'bounce'`; the named
membership, if `email_eligible` or `enrolled` and selecting that row →
`selected_contact_method_id = null`, `status = 'blocked'`,
`blocked_reason = 'email_bounced'`; every other `email_eligible` membership
selecting the row → the same pair (L3); `enrolled` memberships elsewhere are
**counted, not touched** (`untouched_enrolled_count`; review F12) — Sending
owns those enrollments and their own bounce will arrive. Audit
`contact_method.invalidated`, actor `provider`. Outcomes: `invalidated`,
`already_invalidated`, `already_terminal` (membership `completed`; address
invalidated, membership untouched, no task), `selection_mismatch`,
`status_conflict` (`pending_enrichment`, `linkedin_only`, `blocked`),
`not_found`. Never `company_suppressions`, never another of the person's rows,
never `linkedin_only`.

Exposed as the use case `invalidateContactMethodForBounce(store, command)` in
`packages/application/src/contact-invalidation.ts` over `ContactInvalidationStore`,
implemented by the database package; Sending's `process-webhook-inbox-v1` calls
the **use case** in the same step after `record_hard_bounce` (alignment §2),
never the SQL.

### 3.7 — S7 · Reads for Publish and the figures (migration #7)

`private.load_enrichment_member_facets(actor pair, p_campaign_id)` implements
Publish's `CampaignMemberEnrichmentFacetPort` by name (alignment §3): per
membership `status`, `latest_attempt_error_code`, `latest_attempt_outcome`,
`latest_attempt_completed_at`, `attempt_count`, `identity_match`; plus the
batch halt pair and `pending_slow_after_minutes`. Publish renders; computes
nothing.

**The figures**, in `load_enrichment_connection_summary` at read time (G6),
over the partial index of §3.1: a qualifying attempt is `provider = 'crust'`,
`status = 'succeeded'`, `identity_match <> 'uncertain'`; a hit is
`outcome = 'verified_personal'` **and** its `contact_method_id` row is not
`invalid` / `bounce` (P12). Locked cohort = the first 100 qualifying by
`(completed_at, id)`, locked when a hundredth exists, with its date; rolling =
the last 100. Beside them: counts of `error` outcomes, `ambiguous` codes and
`uncertain` matches; `sum(provider_credits_used)` over all Crust attempts ÷
hits. No materialisation, no stored percentage.

### 3.8 — S8 · The entitlement probe script

`scripts/providers/crustdata-probe.ts`, run as `pnpm exec tsx` by hand.
Behaviour is requirements §4·H "The probe" step for step: reads
`CRUSTDATA_API_KEY` through `@provena/config`'s workflows environment, Phase A
= discovery + credits, Phase B only behind `--enrich <url>` with an interactive
"go", prints redacted shape only, writes the fixture under
`packages/integrations/test/fixtures/crustdata/`. The ad-hoc run of 2026-09-06
becomes this checked script; Phase B has not run.

---

## 4. How it all connects

### 4.1 One batch, end to end

```
Publish confirm (one txn)          →  memberships pending_enrichment
                                      + outbox provena/publication.enrich.requested.v1 {recordId: batch}
dispatch-outbox-v1 (generic lane)  →  Inngest event, id = outbox row id
enrich-publication-v1              →  probe-and-ensure crust row · account-level? halt · load member ids
                                      · step.sendEvent: one campaign-member.enrich event per member
enrich-campaign-member-v1 (×N)     →  throttle 10/min: claim|resume → Crust → complete (with effect) | fail
                                      account-level failure → halt batch; later members see batch_halted
Members card (Publish)             →  facets (S7) + Publish's own rows; Retry batch → retry_ (S2)
Launch gate                        →  counts email_eligible
Sending                            →  enrols email_eligible; on hard bounce calls the S6 use case
```

### 4.2 Seams to sibling projects

| Seam                                                                                                                                                                                                                        | Direction | Contract                                                                                                                                                                                              |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Batch event                                                                                                                                                                                                                 | Publish → | Registered in Publish's migration 2; generic lane `integration`; envelope `companyId`, `roleId`, `candidacyId: null`, `recordId` = batch id. This slice consumes; `retry_` re-emits with its own key. |
| Membership status column                                                                                                                                                                                                    | Publish → | Publish writes `pending_enrichment` once and never again touches status/selection/timestamps/reason.                                                                                                  |
| `blocked_reason` vocabulary and `packages/domain/src/campaign-membership.ts` parsers                                                                                                                                        | Publish → | This slice writes `suppressed` and `email_bounced` only.                                                                                                                                              |
| `contact_safety_checks.phase = 'publish'`, the suppression reason fix (#1); `private.normalize_linkedin_url`, `private.normalize_email`, `private.find_person_suppression` and the `extensions.digest` hash convention (#2) | Publish → | `claim_` calls Publish's SQL normalisers and `find_person_suppression`, never re-ports them; hashes computed in SQL identically, pinned to the shared vectors in pgTAP 39.                            |
| Batch halt pair                                                                                                                                                                                                             | → Publish | Two columns added by #4; Publish's batch read (#6) returns them when present; the summary union already has the state.                                                                                |
| Enrichment facet                                                                                                                                                                                                            | → Publish | `CampaignMemberEnrichmentFacetPort` (Publish's name) ← `load_enrichment_member_facets` (#7).                                                                                                          |
| Fifteen-minute threshold                                                                                                                                                                                                    | → Publish | `enrichment_policy.pending_slow_after_minutes` on the facet; before #7 Publish shows elapsed time without the label (alignment §2).                                                                   |
| Retry action                                                                                                                                                                                                                | → Publish | `features/outreach/enrichment-actions.ts` is Enrichment's; Publish's `batch-summary.tsx` imports it.                                                                                                  |
| `email_eligible` + one selected row                                                                                                                                                                                         | → Sending | The only address Sending may use. Launch gate counts `email_eligible`.                                                                                                                                |
| Hard bounce                                                                                                                                                                                                                 | Sending → | `process-webhook-inbox-v1` calls `invalidateContactMethodForBounce` (use case) after `record_hard_bounce`; never writes `contact_methods` or membership status itself.                                |
| Instantly connection row                                                                                                                                                                                                    | shared    | `status` is the probe's alone; Sending's webhook state goes into `config_json` on this slice's Q5 shape.                                                                                              |
| LinkedIn URL normal form                                                                                                                                                                                                    | → Owner A | Requested, not required: this slice sends `raw_value` and normalises on read (F6).                                                                                                                    |
| `OutreachProvider` widening                                                                                                                                                                                                 | shared    | `crust` added in #4's PR; Sending's fingerprints unaffected.                                                                                                                                          |

---

## 5. The provider subsystem in detail

### 5.1 The events

Publish's batch event, consumed unchanged; validated in-handler against the
registry envelope, a malformed payload is a `NonRetriableError`.

**One new Inngest-only event**, `provena/campaign-member.enrich.requested.v1`,
declared in `packages/contracts` with `eventType(name, { schema, version: "1" })`
as `draft-campaign-copy-v1` does, and sent from the batch function with
`step.sendEvent`. It is **not an outbox event**: the durable intent it carries
is already durable (the membership row and the batch row), and it exists only
to give each member its own run. Payload: `campaignMembershipId`,
`publicationBatchId`, `roleId`, `companyId`, `correlationId`. Event id =
`enrich-member:<membershipId>:<batchOutboxEventId>` so a replayed fan-out step
cannot double-send within Inngest's dedupe window. `findUnsafeEventValues` and
the testkit's `personal-data-canary` run over it in the worker tests.

### 5.2 The two workflows

```
enrich-publication-v1
  concurrency: [{ key: "event.data.roleId", limit: 1 }]
  retries: 3
  triggers: [{ event: "provena/publication.enrich.requested.v1" }]

enrich-campaign-member-v1
  throttle: { limit: enrichmentThrottlePerMinute /* 10 */, period: "1m" }
  concurrency: [{ limit: 2 }]
  retries: enrichmentMemberStepRetries /* 5 */
  triggers: [{ event: "provena/campaign-member.enrich.requested.v1" }]
  onFailure: fail_enrichment_attempt(processing attempt, 'retries_exhausted') if one exists
```

**Batch function**, steps returning ids and codes only:

1. `step.run("probe-and-ensure-connection")` — the S5 probe when a port exists,
   else record `disconnected` / `provider_not_configured`. On
   `provider_not_configured` / `provider_not_entitled` → `halt_enrichment_batch`
   and return: every member reads the batch's code; the card is already
   degraded (screens SE3).
2. `step.run("load-batch-members")` — the batch's `pending_enrichment`
   membership ids in publish order.
3. `step.sendEvent("fan-out", …)` — one member event per id. Done.

**Member function**, one `step.run("enrich-member")` (the whole sensitive
operation), returning a code:

1. `claim_` → `reused` / `blocked` / `skipped_not_pending` / `batch_halted` /
   `campaign_archived` / `role_inactive` / `provider_not_configured` /
   `retries_exhausted` → return that code. `in_flight` → throw
   `RetryAfterError("in_flight", "3m")`: five retries at three minutes is
   fifteen, longer than the ten-minute attempt lease, so a member waiting on
   another Role's stalled attempt always sees the takeover before its step
   retries run out (review N3). If Inngest gives up anyway, `onFailure` calls
   a small worker-only `private.dead_letter_enrichment_member(p_campaign_membership_id, p_correlation_id)`
   that fails the open attempt with `retries_exhausted`, or — when none is
   open — inserts a `dead_lettered` attempt with that code **when a `crust`
   connection row exists** (the row's `provider_connection_id` is a not-null
   FK); when there is none, the failure was `provider_not_configured`, the batch
   is already halted, and the member reads that (review D2). So no member is
   ever left pending without either a ledger row or a batch halt.
   `claimed` or `resumed` → continue with that attempt id.
2. Effect: `ProviderIdempotencyPort.claim` with scope `provider_effect:crust`,
   fingerprint `{ provider: "crust", effectName: "contact_enrich", subjectId: attemptId }`,
   `leaseSeconds: 120`. The executor used here is a thin sibling of
   `executeProviderEffect` whose **completion is delegated**: it claims,
   performs, and hands the captured value to a callback instead of calling
   `idempotency.complete` itself (§1.4). Outcomes:
   - `claimed` → call the adapter (deadline now + 30 s) → on `accepted`:
     `complete_enrichment_attempt(attemptId, scope, key, …value)` — one
     transaction for effect and attempt; on `rejected`: `fail_(…code)` (which
     fails the effect), then account-level → `halt_` and return `halt:<code>`;
     `retryable && retry_allowed` → `RetryAfterError(code, retryAfterMs ?? "60s")`;
     else return the code; on `ambiguous` → `fail_(…'ambiguous')` (marks the
     effect ambiguous), then the **E6 re-attempt**: `claim_` again (a new
     attempt, a new effect subject) and run once more; a second ambiguity
     returns `ambiguous`.
   - `in_flight` (a live lease from a crashed-but-not-expired run) →
     `RetryAfterError("effect_in_flight", "60s")`.
   - `expired_claim` → reconcile answers `indeterminate` (Crust has nothing to
     list for a synchronous call) → the effect is `ambiguous` → `fail_(…'ambiguous')`
     → the E6 re-attempt as above. **This is the crash-recovery path** (review
     F1): a `resumed` claim always lands here or on `completed`.
   - `completed` (a replay after the combined transaction committed) →
     `complete_` answers `already_completed`; return its stored outcome.
     Because effect and attempt complete together, "effect completed, attempt
     still processing" cannot occur; if it ever does (a row edited by hand) it
     is treated as `ambiguous` (review F2 option b as the backstop).
   - `taken_over` from `complete_` or `fail_` (this run's attempt was failed
     by another membership's takeover while its Crust call was in flight, §3.2
     step 7) → nothing is written; re-run `claim_`, which answers `in_flight`,
     `reused`, or — if the taker's own attempt has since failed terminally —
     `claimed`, within the budget (review D4); continue or return accordingly.
   - `effect_not_processing` from `complete_` or `fail_` → the attempt is
     already terminal as `ambiguous`; take the **E6 re-attempt** branch exactly
     as for `ambiguous` (review D1).
3. Return the code.

**Retries and the budget** (review F3). A retryable code fails the attempt row
(so the ledger is honest) and throws; the next execution is a **new attempt
via `claim_`**, which is where the 5-in-24-hours budget lives. Step retries
are set to the same number so Inngest never gives up before the budget does;
if it does anyway (infrastructure), `onFailure` fails the open attempt with
`retries_exhausted`, or writes a `dead_lettered` one when none is open (N3).
A `429` on one member therefore never touches the batch:
only account-level codes call `halt_`, and only from the member that observed
them; later members see `batch_halted` from `claim_` and spend nothing.

**Pacing** (review F7, alignment §2): `throttle` is Inngest's server-side
token bucket over function runs — ten starts per minute regardless of how many
batches are in flight — so it is the provider-honest limit; `concurrency: 2`
merely bounds simultaneous sockets. **Retries are not re-admitted through the
throttle** (review N5): `throttle` governs run starts, and a step retry after
a `RetryAfterError` is scheduled by the step itself. The real bound during a
`429` storm is therefore `concurrency: 2` simultaneous runs, each waiting the
provider's `retryAfterMs` — at most two calls per reset window, which is
acceptable. The limit is a code constant because function config is static at
registration; changing it is a deploy, and probe A showed limits are per
endpoint so sourcing does not share the bucket.

### 5.3 The adapter call, precisely

Inside the member step only: `claim_` returns `profile_url`; the adapter is
called with `{ profileUrl }` and a `ProviderCallContext`; the outcome's
addresses are captured by closure and go straight into `complete_`'s
`p_addresses` and nowhere else — not into the step return, not into a log, not
into the telemetry event, not into the effect store (which records the request
id as `external_id`). The step's return is the outcome code.

### 5.4 The closed failure states

| Code                                  | Class     | Worker does                                                 | Member reads (screens §C)                                |
| ------------------------------------- | --------- | ----------------------------------------------------------- | -------------------------------------------------------- |
| `provider_not_configured`             | account   | batch halts before any member event                         | Crust Data isn't configured                              |
| `provider_not_entitled`               | account   | batch halts at the probe, or the first `403` halts          | Contact enrichment isn't enabled on the account          |
| `provider_authentication_failed`      | account   | halt                                                        | Crust Data refused Provena's credential                  |
| `provider_credits_exhausted`          | account   | halt                                                        | The Crust Data account has no credits left               |
| `provider_rate_limited`               | retryable | `fail_` then `RetryAfterError` after reset + jitter         | Crust Data is rate limiting — will retry                 |
| `provider_unavailable`                | retryable | `fail_` then backoff, budget 5 / 24 h                       | Crust Data didn't answer — will retry                    |
| `provider_timeout`                    | retryable | same                                                        | Crust Data timed out — will retry                        |
| `provider_response_malformed`         | terminal  | `fail_`, done                                               | Crust Data answered in a shape Provena doesn't trust     |
| `provider_invalid_request`            | terminal  | `fail_`, done                                               | Crust Data rejected the request for this person          |
| `ambiguous`                           | terminal  | one automatic re-attempt first (E6)                         | Couldn't check — retry                                   |
| `retries_exhausted`                   | terminal  | `dead_lettered` by `claim_` or `onFailure`                  | Gave up after five tries                                 |
| `identifier_missing`                  | terminal  | `fail_` without a call                                      | No LinkedIn URL on record for this person                |
| `identity_uncertain`                  | miss      | `complete_` as `not_found` + `identity_match = 'uncertain'` | (LinkedIn-only) Couldn't confirm this is the same person |
| `role_inactive` / `campaign_archived` | hold      | return; member pending; Retry after un-archive              | Paused — the Role was archived                           |

### 5.5 PII and observability

- **Events**: ids and a correlation id in both events.
- **Step results**: outcome codes. The worker tests run `personal-data-canary`
  over every step result, telemetry event **and `audit_events` row** (review
  F14) with a fixture containing addresses.
- **Logs and telemetry**: attempt id, membership id, Role and Company ids,
  operation, status bucket, duration bucket, credits used, rate remaining,
  request-id present, code. Never the URL, an address, a name, a header value.
- **Audits**: `campaign_member.enrichment_{reused,completed,failed,retried}`,
  `contact_method.invalidated`; payloads are ids, statuses, outcome, attempt
  number, and for a reuse an age bucket — never another Company's membership
  or attempt id (F8).
- **Effect store**: `external_id` is the provider request id, never an
  address.
- **Errors**: `ProviderCallError` carries a code and classification only.
- **The key**: read once in the composition root; held in the adapter's
  closure; no outcome, telemetry or error has a path to it.

---

## 6. Failure and degraded behaviour

- **No key.** Port null → batch step 1 records `disconnected` /
  `provider_not_configured`, halts, no member events; card "Not configured".
  This is every local and CI run, so it is the most-tested path.
- **Endpoint disabled (today's real state).** Probe records `degraded` /
  `provider_not_entitled`; the batch halts at step 1 without a call. When Crust
  enables it, the next probe clears `degraded` and a Member presses _Retry
  batch_.
- **Credits run out mid-batch.** The member that sees `402` fails its attempt,
  halts the batch, the card turns amber with the reason; members already
  completed keep their results; members still queued read `batch_halted`.
- **Rate limited.** That member's attempt is failed with the code and its step
  retried after the provider's reset (outside the throttle; bounded by
  `concurrency: 2`); no other member is affected; the budget caps it at five.
- **Crash between `claim_` and completion.** The next execution's `claim_`
  answers `resumed`; the effect claim is `in_flight` (wait) or `expired_claim`
  → `ambiguous` → one re-attempt. Worst case one duplicate two-credit lookup,
  visible in the ledger. Nothing deadlocks: the attempt lease (10 min), fenced
  by the effect row, frees a person held by a dead run for other Roles; a
  slow-but-alive owner is bounded at one extra call and answers `taken_over`.
- **Two Roles buy the same person at once.** The second's `claim_` answers
  `in_flight`, waits three minutes, re-claims and reuses the first's verified
  row.
- **Fan-out lost.** Inngest accepted the batch event but the run died inside
  the fan-out step before it was memoised: no member event exists and the
  outbox scan cannot recover it, because the member event is not an outbox row
  (review N6). Members stay `pending_enrichment` with no halt; the batch reads
  "still finding" past fifteen minutes, and _Retry batch_ — whose
  `nothing_to_retry` already admits "pending members, no halt" — re-emits the
  batch event. This is the one recovery the outbox does not provide, and it is
  a human click, not silence.
- **Shared row re-observed worse.** Company B's call sees `catch_all` for the
  address Company A's member selects: the row stays `verified`, B's attempt
  records `provider_status = 'catch_all'`, B's member is `linkedin_only` unless
  another verified address was returned. A's member is unaffected (I9).
- **Suppression lands between publish and the call.** `apply_company_suppression`
  blocks the member; `claim_` answers `skipped_not_pending`; or the re-check
  catches the seed-row gap and blocks with a `publish`-phase safety row.
- **Bounce after a reply.** `already_terminal`; no task.
- **The database answers a shape the repository will not trust.**
  `invalid_result`; the card and facets render "Status unavailable".

---

## 7. How each layer is tested

| Layer                                               | What it proves                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Runs under                           |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| **pgTAP 39** (`39_contact_enrichment_ledger`)       | Every `claim_` outcome incl. `resumed`, `batch_halted`, `campaign_archived`, the abandoned-attempt takeover and **claim after crash**; reuse inside/outside 90 days and across Companies; the reuse audit carrying no foreign ids; the budget; `complete_` completing the effect row in the same transaction; `complete_` and `fail_` on a terminal attempt leaving the effect row untouched (N4); `complete_` against a non-`processing` effect terminalising the attempt as `ambiguous` and touching no effect row (D1); `dead_letter_enrichment_member` with and without a `crust` row (D2); a late completion after a takeover answering `taken_over` with no write; the takeover refused while the victim's effect lease is live; every upsert row of the F6 table incl. the lateral `risky` ↔ `unverified` move; `contact_method_id` written; both coherence checks, incl. the first `claim_` insert passing them (N1); the halt pair; the `publish`-phase row hashed identically to Publish's vectors; `retry_` key uniqueness (retry after halt, retry twice); `@`-free attempts and audits | `pnpm db:test`                       |
| **pgTAP 40** (`40_provider_connection_probe_crust`) | The probe for `crust` with `p_observed_json`; Instantly's behaviour byte-identical; the figures over synthetic ledgers (99 vs 100, a bounced hit, an `uncertain` excluded)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `pnpm db:test`                       |
| **pgTAP 42** (`42_contact_invalidation`)            | Every `invalidate_` outcome incl. `already_terminal`, L3's fan-out and the untouched-enrolled count; the facet read's exact key set                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `pnpm db:test`                       |
| **`@provena/domain` vitest**                        | Status mapping incl. unknown strings; first-deliverable selection; identity rule; closed codes and `isRetryable`; `reuseIsFresh`; `decideContactMethodUpsert` for every row of the F6 table; `OutreachProvider` widening in the effect conformance table                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `pnpm test`                          |
| **`@provena/application` vitest**                   | `enrichCampaignMember` against the fake port and an in-memory store: reuse, block, halt, `resumed` → `expired_claim` → re-attempt, one automatic re-attempt on ambiguity, `completed` replay, budget exhaustion; `invalidateContactMethodForBounce` mapping                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `pnpm test`                          |
| **`@provena/integrations` vitest**                  | Schemas against the checked-in probe A fixture and synthetic contact fixtures; the loud-failure contract test for a new probe B fixture; HTTP → code table; business array dropped; unknown `status` tallied; deadline → ambiguous; no address in any telemetry event                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `pnpm test`                          |
| **Workflow vitest**                                 | `InngestTestEngine` over both functions: fan-out, no key, not entitled, `402` halt from one member with later members reading `batch_halted`, `429` retry within budget, crash-and-resume (F1), canary over step results and audits                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `pnpm test`                          |
| **`apps/web` vitest**                               | Settings loader union; card states SE1–SE6; figures block pre- and post-lock; facet → row-line mapping; the retry action's zod refusals                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `pnpm test`                          |
| **Function registry**                               | `route.test.ts` grows by two function ids; the generic-dispatcher expected-name test is unchanged (the member event is not an outbox event)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `pnpm test`, `pnpm test:integration` |
| **Playwright**                                      | Settings card in every state from a `pg`-inserted connection row and ledger (incl. a 100-attempt fixture); Members rows for each facet code; axe on both                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `pnpm test:e2e`                      |
| **Operator, once**                                  | Probe A re-run (expect `enabled`), Probe B, one live end-to-end batch on a synthetic Role — the closing steps                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | by hand, approved                    |

No test calls Crust. The fixture directory holds redacted shapes only.

---

## 8. How this decomposes

Follows the alignment note's waves; migration numbers are the shared sequence.

| Order  | Coherent outcome                                                                                                                                        | Why it can stand alone                                                     |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Wave 0 | **Pure code, no migration.** Crust client, schemas, mapping, fakes; port reshape; probe script; `OutreachProvider` + `crust`; domain decisions.         | `pnpm check` only; parallel with everything.                               |
| #4     | **The ledger can be written.** S1 + S2 (`claim_`/`complete_`/`fail_`/`halt_`/`retry_`), `enrichment_policy`, the halt pair. After Publish's #1 and #2.  | pgTAP 39. No UI, no provider.                                              |
| #5     | **The connection is known.** Probe parametrised, the probe step in `reconcile-provider-v1`, the Settings card (SE1–SE6), `CRUSTDATA_API_KEY` in config. | pgTAP 40. Card reads "Not configured" / "Degraded — not enabled" honestly. |
| Wave 2 | **A batch enriches.** Both workers, the member event, the retry action; Publish's rows light up through the facet once #7 lands.                        | End to end against fakes; live only when entitled.                         |
| #7     | **A bounce invalidates; Publish reads the facet.** S6 use case, S7 read.                                                                                | pgTAP 42; Sending's #12 waits on it.                                       |
| Close  | Probe A re-run, Probe B fixture, mapping tightened, one live batch.                                                                                     | Gated on Crust enabling the endpoint. Nothing upstream changes.            |

`WORKER_MIN_SCHEMA_REVISION` bumps at #4 and #7 (alignment §1). One migration
in flight per checkout.

---

## 9. Risks and non-goals

| Risk                                                                  | Mitigation                                                                                                                                                                                                                                  |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The `status` vocabulary differs from the documented four              | Unknown values map to `unverified` and are tallied; the closing steps tighten the mapping; nobody is emailed on an unknown status                                                                                                           |
| A match with no personal email is billed                              | Credits recorded per attempt; credits per verified email shown; cost, not behaviour, moves                                                                                                                                                  |
| Crust's response envelope differs between guide and schema            | Inbound schema requires discriminators only; the probe B fixture narrows it and the contract test forces a re-check                                                                                                                         |
| Publish's #1/#2 slip behind #4                                        | Shared sequence; `claim_`'s `publish`-phase insert fails the check constraint loudly                                                                                                                                                        |
| The abandoned-attempt takeover (10 min) fires on a slow-but-alive run | The takeover is fenced by the effect row (no row, or lapsed lease and not `completed`); a live owner past ten minutes needs a stalled database write, and is bounded at one extra paid call, answering `taken_over` instead of writing (N2) |
| The member event is not an outbox row                                 | A fan-out lost before memoisation is recovered by _Retry batch_, not by the outbox scan (N6); §6 says so                                                                                                                                    |
| `throttle` limit is a deploy-time constant                            | Provider limits are not product policy; probe A gives the rpm; one constant, one PR                                                                                                                                                         |
| Widening `OutreachProvider` touches Sending's effect code             | Additive union member; conformance table covers it                                                                                                                                                                                          |
| A duplicate two-credit lookup on ambiguity                            | Accepted (E6); visible in the ledger                                                                                                                                                                                                        |

**Non-goals.** Clay; profile enrichment; the batch endpoint; phone numbers and
business addresses; any address entry; raw payload retention; a second
verifier; the Candidates drawer; Sending's webhook and bounce detection; the
HeyReach export.

---

## 10. Open questions, with defaults

| #   | Question                                     | Default                                                                                                                                                                                                                                                    | Review verdict        |
| --- | -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| 1   | Where the account-level halt lives           | Two columns on `campaign_publication_batches` in #4; Prisma/classification for Publish's table updated in the same PR                                                                                                                                      | agreed                |
| 2   | Per-person in-flight guard                   | Generated `active_person_id` + total unique index, the `resumed` path, and the 10-minute takeover fenced by the effect row with a `taken_over` outcome for the late owner; `in_flight` waits 3 m × 5                                                       | agreed with F1; N2/N3 |
| 3   | What _Retry batch_ emits                     | Re-emit Publish's event with a fresh outbox row keyed `…:retry:<idempotency key>`                                                                                                                                                                          | agreed with F4        |
| 4   | Rate limiting and pacing                     | Per-member function with `throttle { limit: 10, period: "1m" }`, `concurrency: 2`; the limit is a code constant since function config is static; no `step.sleep`, no policy column                                                                         | **changed** (F7)      |
| 5   | Observations on the connection row           | `config_json` with `schema_version`; Sending's webhook state shares the shape                                                                                                                                                                              | agreed                |
| 6   | Which URL value is sent to Crust             | `person_identifiers.raw_value` of the primary `linkedin_url`, inside the step only; normalised only for the suppression match; re-decide after the URL-form check                                                                                          | agreed                |
| 7   | Probe function shape                         | Parametrise `record_provider_connection_probe`; Instantly's pgTAP byte-identical; a separate never-throwing step in the cron                                                                                                                               | agreed with F11       |
| 8   | Facet read                                   | `load_enrichment_member_facets` implementing Publish's `CampaignMemberEnrichmentFacetPort`                                                                                                                                                                 | agreed                |
| 9   | Effective credit price                       | Nullable pair on `enrichment_policy`, set by migration when known                                                                                                                                                                                          | agreed                |
| 10  | Storing `ambiguous` and `identity_uncertain` | `failed` + `error_code = 'ambiguous'`; `identity_match` on `succeeded` rows; coherence checks `(status in ('pending','processing','succeeded')) = (error_code is null)` and `(status = 'succeeded') = (identity_match is not null)`; `cancelled` forbidden | **changed** (F9, N1)  |
| 11  | The member event's transport                 | `step.sendEvent` from the batch run, an Inngest-only contract event with an id derived from membership and batch outbox ids; **not** an outbox row — its intent is already durable                                                                         | new                   |
| 12  | The effect executor variant                  | A completion-delegating sibling of `executeProviderEffect` in `packages/application`, sharing `settleReconciliation` and the claim switch; `executeProviderEffect` itself is untouched; the SQL completes attempt-then-effect (N4)                         | agreed (F2, N4)       |

---

## 11. Divergence register

| #   | Companion document                                                                                | Architecture                                                                                                                               | Kind                                 |
| --- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------ |
| 1   | Requirements K1 — "created by the first probe", on the Instantly pattern                          | The probe function is Instantly-only today and is parametrised by migration #5 (§1.3 item 1)                                               | **Correction**                       |
| 2   | Requirements B10 — effect keyed on `(membership id, attempt number)`                              | Keyed on the attempt id as `subjectId` with `provider: "crust"`; the effect completes in the attempt's own transaction                     | **Refinement**                       |
| 3   | Requirements B9 — "remaining members stay pending with the stopping code"                         | The code is stored once on the batch (halt pair); `claim_` answers `batch_halted` for the rest                                             | **Refinement** — no fake ledger rows |
| 4   | Requirements B7 / E10 — "at most one call in flight per Role", "ten per minute" as a policy value | Inngest `throttle` on a per-member function; the limit is a code constant; per-Role concurrency is on the batch function only              | **Refinement** (review F7)           |
| 5   | Requirements B6 — "five attempts per member within 24 hours" with retries "on a bounded schedule" | Each retry is a new attempt via `claim_`, which owns the budget; step retries mirror it; `onFailure` closes an open attempt                | **Made concrete** (review F3)        |
| 6   | Requirements E3 — reuse "refreshes the same row's `verified_at`"; C3 — "every one is stored"      | The F6 upsert table: a row selected anywhere is never downgraded; `invalid` is never written by an observation over an existing row        | **Hardened** (review F6)             |
| 7   | Requirements V1-OUT-63 / §4·H — the probe as an operator-run script                               | A checked script under `scripts/providers/`, reading the key through `@provena/config`                                                     | **Made concrete**                    |
| 8   | Requirements E2 — "an additive credits column"                                                    | `provider_credits_used`, `provider_request_id`, `provider_status`, `identity_match`; `contact_method_id` written                           | **Made concrete**                    |
| 9   | `ContactEnrichmentPort` as declared in `outreach-ports.ts`                                        | Reshaped on `SendingInfrastructureCallOutcome<ContactEnrichmentValue>`; request is `{ profileUrl }`; moved to `contact-enrichment-port.ts` | **Correction**                       |
| 10  | Requirements A5 — suppression re-read "for this person's LinkedIn URL and any stored addresses"   | Also the person-id match, through Publish's `find_person_suppression` and SQL normalisers; hashes via `extensions.digest` in SQL           | **Hardened**                         |
| 11  | Requirements §4·L — "an `enrolled` member elsewhere is left to its own bounce"                    | Counted in `untouched_enrolled_count` so Sending's mapping is closed                                                                       | **Made concrete** (review F12)       |
| 12  | Requirements F4 audit — "attempt number, actor"                                                   | The reuse audit carries no attempt id at all, since the attempt may be another Company's                                                   | **Hardened** (review F8)             |

None of these changes a product rule; each is traceable to a verified fact, a
review finding, or a platform convention, and the requirements remain
authority on behaviour.

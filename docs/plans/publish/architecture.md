# Publish — architecture

| Field                    | Value                                                                                             |
| ------------------------ | ------------------------------------------------------------------------------------------------- |
| Status                   | `Accepted baseline — revision 4; owner approved 2026-09-06`                                       |
| Owner                    | Tharsihan (Engineer B)                                                                            |
| Target                   | V1 — PRD §3.4 "Publishing & sending", as rewritten in [`requirements.md`](./requirements.md)      |
| Companion documents      | [`requirements.md`](./requirements.md) (Final, rev 3), [`screens.md`](./screens.md) (rev 3.1)     |
| Binding alignment        | `docs/plans/outreach/arch-alignment.md` — migration order 1–13, pgTAP 37–50, shared-object owners |
| Sibling contracts        | `../contact-enrichment/architecture.md`, `../sending/architecture.md`                             |
| Verified repository base | `5f00f87b61d2691236bd12d5a27bd71c001c7aee` (`main`)                                               |
| Last verified            | `2026-09-06`                                                                                      |

**Delivery-planning update — 2026-09-06.** The owner approved the reviewed architecture baseline and requested implementation plans and Linear tickets. Planning now uses merged HEAD `917a6a458f573ace43e35ff43d5eb74c598b0e62` (main `9bd06cefa8b7f7d51907e24c0560e63782d31cc5`). The historical evidence base above is retained; current-code deltas and checks are recorded in [the delivery plan](./plan.md). Alignment revision 3.2 preserves all thirteen logical migrations and moves the planned suites to 37–50 because main now owns suite 36. Provider proof, hosted activation and first-send authority remain separate gates.

This document turns the requirements into an architecture: the systems the slice
is made of, what each one owns, the exact contract obligations each carries, and
where the seams fall. It is **not** the delivery plan. Revision 2 adopts the
alignment document's migration order (Publish owns 1, 2, 3 and 6 of thirteen),
its pgTAP allocation (37, 38, 39, 42), its shared-object ownership, and answers
every finding in `docs/plans/outreach/arch-review-publish.md`; revision 3 closes
the four residuals of `arch-review-publish-2.md`. **Alignment amended
2026-09-06 by the lead:** the members and batches reads land in migration 2,
and migration 6 depends on 2 only — the halt pair reaches the card through
Enrichment's `load_enrichment_member_facets`, not through a re-created read.

Revision 4 (2026-09-06) repairs publication serialization, normalized suppression
resolution and immutable export storage after an additional adversarial review.
The product decisions and requirements/screens signoff remain; the implementation
clarifications are folded into those companions so they no longer prescribe a
different mechanism. No product code or migration has been implemented. The
thirteen migration positions and pgTAP allocation remain the binding sequence;
the additional duties belong to migrations 2 and 6, and Sending's migration 11
inherits the corrected suppression body.

Every current-state claim below was re-verified against migrations, code or
tests at the base above. Where the requirements' own current-state claims need
adjusting, §1.3 says so; where this design knowingly departs from a companion
document, §11 records it.

---

## 1. The verified starting position

### 1.1 What already exists and is reused unchanged

| Asset                                                                                                                                                | Evidence                                                                                                                                                                                                                  |
| ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app.campaign_publication_batches`, `app.campaign_memberships` and the `campaign_member_status` enum                                                 | `supabase/migrations/20260830020852_create_v1_product_schema_baseline.sql:1981`, `:1996`, `:104`                                                                                                                          |
| `app.exports`, `app.export_rows`, `app.file_artifacts`                                                                                               | baseline `:642`, `:657`, `:558`; composite FKs `:3329-3356`                                                                                                                                                               |
| `app.contact_safety_checks` and `app.contact_safety_subjects`                                                                                        | baseline `:1788`, `:1770`                                                                                                                                                                                                 |
| `candidacies_ready_pool_idx` — the Ready pool, already indexed                                                                                       | baseline `:1305`                                                                                                                                                                                                          |
| `private.transition_candidate`, its `source_required` / `source_conflict` outcomes and replay on `(source_type, source_id, to_state)`                | `20260830215826_activate_candidate_pipeline_transitions.sql:224`, replay at `:305-325`; TS port `packages/application/src/candidate-pipeline.ts:136`; repository `packages/database/src/candidate-pipeline-repository.ts` |
| `private.launch_campaign` with its four operands and `published_members`                                                                             | `20260904100000_campaign_sequence_persistence.sql:505-511`                                                                                                                                                                |
| `private.load_role_outreach_summary` and its `published_member_count`                                                                                | same migration `:588`, `:634-638`; consumed by `outreach-sending-repository.ts:85,679,731`, `sending-view-model.ts:129,352`, `outreach-setup.ts:442`                                                                      |
| The client-review pointer and `campaign_sequence_is_sendable`                                                                                        | `20260904120000_campaign_client_review.sql`; `20260904100000`                                                                                                                                                             |
| `private.apply_company_suppression`, its `contact_safety_subjects` locking, and the TS normalisers                                                   | `20260831213321_activate_company_suppression.sql:184,248,256-262`; `packages/domain/src/company-suppression.ts:350,405`                                                                                                   |
| `extensions.digest(..., 'sha256')` as the hashing convention                                                                                         | `20260902150000_activate_role_brain_generation.sql:78`                                                                                                                                                                    |
| The generic outbox dispatcher, the registry's ownership sets, the envelope and key convention                                                        | `apps/workflows/src/inngest/outbox-dispatcher.ts`; `packages/contracts/src/outbox-events.ts:265-290`; `20260904130000:697-718`                                                                                            |
| The private-bucket pattern: bucket upsert, three `storage.objects` policies, `authorize_*_object`, `file_artifacts` insert, SSR upload/remove helper | `20260902120000_activate_role_brain_transcript_intake.sql:8-40`, `:438`, `:733-752`; `apps/web/src/server/role-brain-transcript-storage.ts`                                                                               |
| The Outreach page, its two loaders and the per-card unavailable pattern                                                                              | `apps/web/src/app/(workspace)/roles/[roleId]/(role-tabs)/outreach/page.tsx`; `features/outreach/*-data.ts`                                                                                                                |
| The fixture-backed Members region                                                                                                                    | `apps/web/src/features/roles/components/outreach-screen.tsx:98`, `:202-245`, `:473`                                                                                                                                       |
| The Launch card's three gate rows and their `en.json` strings                                                                                        | `features/outreach/components/launch-card.tsx`; `Product.Outreach.sending.launch.gates.*`                                                                                                                                 |
| The Server Action idiom and the read-shaped action precedent                                                                                         | `features/outreach/sending-actions.ts`; `loadCampaignSequenceHistoryAction` in `sequence-actions.ts`                                                                                                                      |
| `app.idempotency_records` (not used here; the batch key is the identity)                                                                             | baseline `:2922`; Create Role precedent `20260901120000:180`                                                                                                                                                              |
| The seed's pipeline walk and the e2e fixture's batch/membership insert                                                                               | `scripts/seed/seed.ts:919-947`, `scripts/seed/fixture.ts:927-945`; `apps/web/e2e/outreach-fixture.ts:491-521`                                                                                                             |

### 1.2 What is genuinely absent

- **No product command has ever written `campaign_publication_batches`,
  `campaign_memberships`, `exports`, `export_rows` or `contact_safety_checks`.**
  The seed (as `postgres`), pgTAP 06 and the e2e fixture insert into the first
  two; the last three are virgin.
- No protected read of the Ready pool exists. `open_candidacy` is granted to
  nobody; `transition_candidate` is granted to web and worker and has no
  product caller.
- `provena/publication.enrich.requested.v1` is named in
  `docs/INNGEST_AND_INTEGRATION_CONTRACTS.md:178` and registered nowhere.
- No Storage bucket for exports; no CSV renderer; no download Route Handler
  anywhere in the web app (this slice introduces the pattern).
- No SQL normaliser for LinkedIn URLs or emails; the normalisers are TypeScript.

### 1.3 Corrections to the requirements' current-state claims

1. **`published_member_count` counts every membership** in both
   `load_role_outreach_summary` (`:634-638`) and `launch_campaign` (`:505`).
   V1-OUT-49 changes both. Renaming the summary column is a web-facing shape
   change, so migration 3 bumps `WEB_MIN_SCHEMA_REVISION`, not only `MAX`. §3.6.
2. **The transition's replay key has no candidacy in it.** `transition_candidate`
   looks up `(source_type, source_id, to_state)` and answers `source_conflict`
   when the found event belongs to another candidacy (`:305-325`). A batch id as
   `p_source_id` fails on the second member. **The source is the membership id**
   — `source_type = 'campaign_membership'`, `source_id = membership.id` — which
   is unique per candidacy by `campaign_memberships_campaign_candidacy_key`.
   Earlier requirements V1-OUT-42/V1-OUT-51 said "the batch as its source"; the batch is
   reachable through the membership, and the event log still names it (§11).
3. **The `published` guard has a blast radius outside the function.**
   `scripts/seed/seed.ts:932` walks fixture candidates to `published` through
   `transition_candidate` with `sourceTypeFor('published') = 'publication_batch'`
   and a null `source_id` (`fixture.ts:933`); `supabase/tests/06_…:316` does the
   same. Layer 2 owns both edits (§3.3, §8). The earlier premise that a trigger
   "would fire on the seed's direct inserts" was wrong: the seed goes through
   the function.
4. **`contact_safety_checks` needs identifier hashes, computed in SQL.** The
   command decides which identifiers it checked; TypeScript never sees them.
   `checked_identifier_hashes_json` is `extensions.digest(value, 'sha256')` of
   each normalised value — unkeyed pseudonymisation, consistent with
   `contact_safety_subjects` storing plaintext keys. No domain helper.
5. **The suppression normalisers are TypeScript**, so "the one normaliser the
   suppression code already uses" cannot run inside a SQL function. §3.1 defines
   one normal form in SQL, pinned to the TS fixture vectors.
6. **`apply_company_suppression` writes `status = 'blocked'` with no reason**
   (`:256-262`) while `campaign_memberships_status_fields_check` requires one:
   today the cascade throws whenever a membership exists. Migration 1 is
   correctly first.
7. **`exports` has no idempotency column** and no unique on one; `replayed`
   needs a place to live (§3.7).
8. **The export cannot be "rows first, then the file" inside one transaction**
   (`exports.file_artifact_id not null`; no network call inside a transaction).
   §3.7 keeps E3/E4's guarantees with a fresh immutable upload per invocation,
   a serialized metadata commit and replay of the original artifact. No action
   deletes an upload, because a lost database response is not proof of rollback.
9. **The earlier V1-OUT-46 "derived from the batch's audit record"** would make the UI
   read `app.audit_events`. Exclusions are stored on the batch row (§11).

### 1.4 The enforced repository rules that shape this design most

- **No provider or network call inside a database transaction.** Decides
  §3.7's ordering; keeps §3.2 free of any call.
- **`packages/domain` may import nothing.** The CSV renderer is pure; hashing
  and normalisation for matching live in SQL, with the domain package holding
  only the TS twins and the shared test vectors.
- **All product access is through `private.*`; tables are default-deny.** Every
  read on the Members card is a protected function.
- **Events carry ids only.** The envelope carries `recordId` = batch id.

---

## 2. System inventory

| #   | System                          | Single responsibility                                                                                                                   | Boundary / migration                                                                                                 |
| --- | ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| S1  | **Ready-pool read**             | List a Role's `cpl_approved` candidacies with the facts the dialog shows, suppression pre-checked with the one SQL normal form.         | Reads only. Migration 2.                                                                                             |
| S2  | **Publication command**         | One confirm → one batch, N memberships, N transitions (membership-sourced), N safety checks, one outbox row, one audit.                 | The only writer of batches and of `pending_enrichment`. Calls no provider. Migration 2.                              |
| S3  | **Pipeline source guard**       | Make `published` reachable only through a membership that belongs to the candidacy.                                                     | One guard inside `private.transition_candidate`; seed and pgTAP 06 updated with it. Migration 2.                     |
| S4  | **Blocked-reason vocabulary**   | The closed `blocked_reason` list, its two checks, the dropped personalization columns, the cascade's reason write, the `publish` phase. | Migration 1. `apply_company_suppression`'s final body is Sending's (migration 11); pgTAP 37 must still pass.         |
| S5  | **Members read model**          | Members, batches (with Enrichment's halt pair) and exports as three protected reads; facets through two ports; one summary-line union.  | Members and batches reads and the dismissals table in migration 2. The halt pair arrives on Enrichment's facet read. |
| S6  | **Launch-gate count**           | `published_members` counts `email_eligible`; the summary read returns `member_counts_json`.                                             | Migration 3. Sending re-creates `launch_campaign` on this text in migration 9; pgTAP 39 stays.                       |
| S7  | **HeyReach export**             | Render v1 CSV, store immutable private bytes, record it idempotently, serve the original again.                                         | Migration 6: bucket, insert/select policies only, functions; the Route Handler.                                      |
| S8  | **Members card, dialog, sheet** | Every state in `screens.md` from data.                                                                                                  | `features/outreach/members-*`; trims `features/roles/components/outreach-screen.tsx`.                                |

Owned elsewhere and consumed here (alignment §2): `enrichment_policy` and its
`pending_slow_after_minutes` (Enrichment, migration 4 — Q3 withdrawn);
`load_enrichment_member_facets` (Enrichment, 7); `retry_enrichment_batch` and
`features/outreach/enrichment-actions.ts` (Enrichment); the halt pair on batches
(Enrichment, 4); `load_member_sending_facets` with the Role-scoped unmatched
count and the "not sending" line (Sending, 13).

---

## 3. The systems

Every protected function follows the house idiom: `language plpgsql security
definer set search_path = ''`, `pg_catalog.`-qualified builtins, an
`outcome text` first column, the active-Member pair check first, refusals as
rows. `app.audit_events.action` is free text.

### Migration duties, stated once

Campaign-sequences `architecture.md` §3.1 lists the obligations O1–O19 every
migration carries. Each migration below names its concrete instances; the
generic ones — O1 file shape, O2 revision row, O5 full-signature grants, O6
comments, O8 `01_…` count and `current_revision`, O9 `02_…` privilege heads,
O15 provisioning-inventory entry, O16 docs — are owed by all four and not
repeated.

### 3.1 — S1 · The Ready-pool read

```
private.load_ready_pool(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid
) returns table (
  outcome text,                       -- loaded | role_not_found | actor_forbidden
  candidacy_id uuid, person_id uuid, full_name text,
  current_title text, current_company_name text,
  current_tier smallint, current_ranking_reason text, updated_at timestamptz,
  suppression_id uuid, suppression_reason text,
  suppressed_by_name text, suppressed_at timestamptz,
  other_role_title text
)
```

**One normal form, in SQL, defined by the vector file.** Two immutable
plpgsql helpers, no grant: `private.normalize_linkedin_url(text) returns text`
(→ `linkedin.com/in/<slug>`) and `private.normalize_email(text) returns text`
(→ lower-cased, `+subaddress` stripped). Their contract is not "a line-for-line
port" but a checked-in vector file, `packages/domain/src/company-suppression.vectors.json`,
that the TS normalisers' vitest and pgTAP 38 both run in full, so the two
implementations cannot drift unnoticed. The vectors pin: scheme, `//`, `www`,
mobile prefixes, query and fragment stripping; the host pattern; **percent-decoding
of the slug** (implemented in plpgsql over `regexp_replace` and
`convert_from(decode(...,'hex'),'utf8')`); `pg_catalog.normalize(…, nfkc)` and
lower-casing; and **null, never an exception, for every input the TS twin
rejects** (bare slugs, foreign hosts, malformed emails), so S1 skips an
unusable identifier and S2 records it unchecked rather than aborting the batch. Matching then compares
**normalised values on both sides**: `company_suppression_identifiers.normalized_value`
(already TS-normalised on write) against `normalize_*(person_identifiers.raw_value)`
and `normalize_email(contact_methods.value)`. A seeded
`https://www.linkedin.com/in/slug/` therefore matches a suppressed
`linkedin.com/in/slug` (the named V1-OUT-43 test), and the values S2 uses as
`contact_safety_subjects` keys are the same strings the suppression writer uses.
Normal forms and lock keys are necessary but not sufficient for concurrency:
§5 specifies the common root/person lock order.

`private.find_person_suppression(p_company_id uuid, p_person_id uuid)` (no grant)
wraps that match and returns the active suppression, if any. It loads and
normalizes identifiers itself; callers do not pass a third identifier argument.
S1 calls it without locks, S2 after locking. `other_role_title` is the newest
other-Role campaign membership of the person at the Company.

**Repair the reverse lookup too, in migration 2.** The checked
`apply_company_suppression` resolves a person by exact stored `normalized_value`
and `limit 1` (`20260831213321:205-248`). Leaving that body unchanged would make
the named publish-then-suppress URL-pair test fail even though S1/S2 match it.
Migration 2 therefore re-creates that Member entrypoint on migration 1's text,
retaining `blocked_reason = 'suppressed'`, and adds the §5 lock protocol plus
normalized reverse resolution. A no-grant
`private.find_suppression_person_ids(p_company_id uuid, p_person_id uuid,
p_normalized_identifiers jsonb)` returns all current people matched by the
aggregate's known person ID or any of its effective normalized email/LinkedIn
identifiers (existing plus supplied). Its identifier predicates are the same
as `find_person_suppression` in the reverse direction. Every matched person is
cascaded at this Company; the aggregate's optional `person_id` is not a license
to ignore other identifier matches. Historical/raw identifiers are not rewritten.
The entrypoint discovers the person set, locks it in UUID order, then repeats
resolution; newly discovered people require a bounded transaction retry before
any mutation rather than acquiring an earlier-ranked lock late. Sending migration
11 extracts the cascade from **this migration-2 body** and preserves normalized
resolution and the shared lock order. Shared-body order is 1 → 2 → 11.

**Migration 2 duties (S1's share):** O5 grant `provena_web` on the read only;
O14 none.

### 3.2 — S2 · The publication command

```
private.publish_campaign_members(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid,
  p_candidacy_ids uuid[], p_idempotency_key text, p_correlation_id uuid
) returns table (
  outcome text, batch_id uuid, published_count integer,
  excluded_json jsonb, campaign_version_id uuid
)
```

Order of decisions: actor → shape (1–500 distinct uuids, non-blank key) → replay →
Role/Company/campaign state → Brain approval → client-review arithmetic →
per-candidacy eligibility → write. Identity-only pre-reads discover the lock set;
§5's campaign lock precedes the authoritative replay lookup and all gate reads.

| Outcome                   | When                                                                                                                     |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `actor_forbidden`         | not an active Member                                                                                                     |
| `invalid_request`         | shape; any candidacy not on this Role (whole request)                                                                    |
| `replayed`                | a batch with `(campaign_id, p_idempotency_key)` exists and `request_hash` matches                                        |
| `idempotency_conflict`    | same key, different `request_hash` (sha256 of the sorted ids)                                                            |
| `role_not_found`          | Role missing/archived, Company inactive                                                                                  |
| `campaign_not_found`      | no campaign row                                                                                                          |
| `campaign_archived`       | `campaigns.status = 'archived'` on a live Role (kept; unreachable through the archive trigger)                           |
| `role_brain_not_approved` | `role_brains.latest_approved_version_id` null or not current                                                             |
| `client_review_required`  | current version is null, reviewed pointer is null, or reviewed pointer differs from current; null/null is never approval |
| `check_unavailable`       | the suppression helper raised; nothing written                                                                           |
| `nothing_published`       | every candidacy excluded — no batch, no memberships, no outbox; safety checks + audit still written                      |
| `published`               | at least one membership written                                                                                          |

**Writes, in this order, in one transaction** (the guard in S3 reads the
membership, so memberships precede transitions):

1. `campaign_publication_batches` — current (= client-reviewed) version,
   actor, key, `confirmed_at`, and two **new columns**: `request_hash text not
null` and `excluded_json jsonb not null default '{"schemaVersion":1,"excluded":[]}'`
   (`{schemaVersion: 1, excluded: [{candidacyId, reason}]}`). The schema-tagged
   object is the only accepted representation, including defaults and fixtures;
   SQL checks and the repository parser reject an unversioned array. Existing
   fixture-only batches receive a deterministic request hash and canonical empty
   exclusions during migration; this backfill creates no publish intent.
2. `campaign_memberships` — one per eligible candidacy, `pending_enrichment`,
   `published_at`, same version, `publication_batch_id`.
3. `private.transition_candidate(candidacy_id, 'published', 'member', actor…,
p_source_type => 'campaign_membership', p_source_id => membership.id,
p_expected_lock_version => null, …)` per member; any answer but
   `transitioned` raises and rolls back.
4. `contact_safety_checks` — one row per candidacy in the request, `phase =
'publish'`, `outcome = 'allowed' | 'blocked'`, `matched_suppression_id` on a
   block, `checked_identifier_hashes_json` = `[{kind, sha256}]` over every
   normalised identifier checked, `checked_at`, `correlation_id`.
5. `app.outbox_events` — `event_type = 'provena/publication.enrich.requested.v1'`,
   `aggregate_type = 'campaign_publication_batch'`, `aggregate_id = batch_id`,
   `idempotency_key = 'publication.enrich.requested.v1:' || batch_id`, the
   standard envelope with `recordId = batch_id`, refining `outboxEventId`,
   `companyId` and `roleId` to required UUIDs. Registered in
   `packages/contracts/src/outbox-events.ts` with `lane: "integration"` and no
   ownership set; `dispatch-outbox-v1` claims it and the generic-dispatcher
   test's expected-name list grows by one. Enrichment's retry re-emits it under
   a distinct outbox key (its review F4).
6. `app.audit_events` — `campaign.members_published` / `campaign.publish_refused`
   with batch id, counts, excluded candidacy ids and reason codes. Never names.

**`nothing_published` is not idempotent, and that is accepted:** with no batch
row there is nothing to replay against, so a retried attempt writes a second
set of safety-check rows and a second audit row — two records of two attempts,
which is true. Requirements C5 ("no batch row") stands.

**Migration 2 duties:** O3/O4/O10/O13/O14 for the new table
`app.campaign_batch_dismissals (batch_id uuid, member_id uuid, dismissed_at
timestamptz, primary key (batch_id, member_id), FKs to batches and members)`;
O14 for `request_hash` and `excluded_json` on `campaign_publication_batches`;
O7 `MAX_SCHEMA_REVISION`; O12 pgTAP `38_publish_campaign_members.test.sql`;
O18 seed and fixture (§3.3); O19 `campaign-publication-repository.ts` and
`ReadyPoolPort` / `PublishCampaignMembersPort` in
`packages/application/src/campaign-publication.ts`. Grants: `provena_web` on
`load_ready_pool`, `publish_campaign_members`,
`dismiss_publication_batch_summary`; none on the normalizers/matching helpers.
The normalized reverse matcher, shared lock protocol and second Publish-owned
replacement of `apply_company_suppression` are explicit migration-2 duties;
Sending 11 inherits them. No new migration position or pgTAP number is needed.

### 3.3 — S3 · The pipeline source guard

`private.transition_candidate` is **replaced once** (migration 2) with one
added rule: when `p_to_state = 'published'`, `p_source_type` must be
`'campaign_membership'` and `p_source_id` must reference a
`campaign_memberships` row whose `candidacy_id = p_candidacy_id` and whose
campaign belongs to the candidacy's Role; otherwise `source_conflict`, nothing
written. Replay on the same membership id answers `already_applied`, as today.
Every other edge is untouched; Sending's `in_sequence` / `replied` callers
(migrations 10, 12) are unaffected. `evaluateCandidateTransition` in
`packages/domain/src/candidate-pipeline.ts` gains the mirror so the TS port
refuses before the round trip.

**What the guard breaks, and layer 2 fixes with it (O18):**

- `scripts/seed/fixture.ts:933` — `sourceTypeFor('published')` becomes
  `'campaign_membership'`; `seed.ts` `walkPipeline` inserts, for every candidate
  whose path passes `published`, one seed batch per Role (once) and one
  membership row directly (as `postgres`, the way the e2e fixture does), and
  passes the membership id as `source_id`. The seed's campaign already exists
  (`seedCampaign`, `seed.ts:722`); the batch stamps its current version.
- `supabase/tests/06_candidate_pipeline_transitions.test.sql:316` — the
  `move('published', 'publication_batch', null, …)` step becomes two
  assertions: that move now answers `source_conflict`, and a move with a
  fixture membership answers `transitioned`. pgTAP 06's plan count changes.
- `apps/web/e2e/outreach-fixture.ts:491-521` already inserts batch and
  membership rows; its state-event insert gains the membership source.

### 3.4 — S4 · The blocked-reason vocabulary and the suppression fix (migration 1)

```sql
constraint campaign_memberships_blocked_reason_check check (
  blocked_reason is null or blocked_reason in (
    'suppressed', 'send_check_blocked', 'send_check_unavailable',
    'lead_rejected', 'email_bounced'))
-- A bounce invalidates the selected address, so the selection must be gone;
-- every other blocked reason keeps the selection because the address is
-- still valid and a later un-suppression could use it.
constraint campaign_memberships_bounced_selection_check check (
  blocked_reason is distinct from 'email_bounced'
  or selected_contact_method_id is null)
```

Also: `contact_safety_checks_phase_check` gains `'publish'`;
`personalized_hook` and `personalization_ai_run_id` are dropped (P10; only
seed/e2e rows exist and both are recreated); `private.apply_company_suppression`
is replaced verbatim except that its membership update sets
`blocked_reason = 'suppressed'`. Migration 2 then repairs normalized resolution
and synchronization before the first product membership can be written (§3.1).
Sending's migration 11 extracts that corrected cascade and keeps the reason
write; pgTAP 37 and 38's assertions stay in the suite and must pass after 11.

TS mirror: `packages/domain/src/campaign-membership.ts` —
`campaignMemberStatuses`, `campaignMemberBlockedReasons`, parsers.

**Migration 1 duties:** O14 remove the two columns and the `ai_runs` relation
from `schema.prisma:145`; O7 `MAX_SCHEMA_REVISION`; O12 pgTAP
`37_member_blocked_reason.test.sql` — the two checks in both directions, the
dropped columns, the phase, and `apply_company_suppression` blocking one member
in **each** of `pending_enrichment`, `email_eligible`, `linkedin_only`,
`enrolled` succeeding with `blocked_reason = 'suppressed'`.

### 3.5 — S5 · The Members read model (migration 2)

```
private.load_campaign_members(actor pair, p_role_id, p_offset integer, p_limit integer)
  → outcome | rows: membership_id, candidacy_id, person_id, full_name, current_title,
    current_company_name, status, blocked_reason, published_at, enrichment_completed_at,
    linkedin_only_at, batch_id, batch_confirmed_at, exported_at, other_role_title;
    summary_json on an explicit summary row, separate from paginated member rows;
    whole-campaign status counts, total members, current page and page count
private.load_campaign_publication_batches(actor pair, p_role_id)
  → per batch: id, confirmed_at, published_by_name, published_count, excluded_json
    (names joined at read), counts by current status
private.load_heyreach_exports(actor pair, p_role_id)   -- migration 6
  → per export: id, created_at, created_by_name, row_count, format_version,
    file_artifact_id, object_path
private.dismiss_publication_batch_summary(actor pair, p_batch_id)  -- migration 2
```

The summary row exists even when the page is empty or its requested offset is
beyond the last member. Readers validate the Role/Company association and active
actor, but permit an archived Role's existing members, batches and exports to be
read; only mutation eligibility excludes archive. The result reports archive
explicitly so the card does not have to infer it from a missing read.

`load_campaign_members`, `load_campaign_publication_batches` and the
dismissal command land in migration 2, so layer 2 ships the whole Members
card (alignment amended 2026-09-06 by the lead). The batches read never
carries the halt pair: Enrichment's `load_enrichment_member_facets` returns it
per batch, so the summary-line union's "Batch failed" state gets its data from
the facet port once migration 7 lands, and migration 6 depends on 2 only.

**Facets.** Two application ports Publish names and the siblings implement:
`CampaignMemberEnrichmentFacetPort` over Enrichment's
`private.load_enrichment_member_facets` (status, latest terminal code, halt
pair, `pending_slow_after_minutes`, durable batch `workState`/generation/current
request identifier and `retryEligibility`) and `CampaignMemberSendingFacetPort` over
Sending's `private.load_member_sending_facets` (the V1-OUT-91 map, the
Role-scoped unmatched-reply count, the "not sending" line). Both take the
campaign ID resolved by the protected Role read, never a browser-selected
cross-Role campaign. A database read coordinator executes the Members, batches,
exports and optional facet reads in **one short `REPEATABLE READ READ ONLY`
transaction on one query handle**. It calls the protected functions sequentially,
with a savepoint around each read so a missing function or failed optional read
can roll back independently without poisoning the remaining reads. Domain/action
parsers still validate each result independently. The database adapter owns the transaction and savepoints; every protected read
is compatible with a read-only transaction. The application ports retain their
owners; database repositories bind their implementation to the coordinator's
transaction-scoped query executor without opening a second connection. No provider or other network service is called
inside this transaction.

One snapshot makes base statuses, batch counts and facets describe the same
committed state. Summary buckets are computed from that snapshot, with membership
status authoritative and sibling facets supplying only the refinements they own.
A facet claiming a different base status is invalid/unavailable, not a second
status to count. Every member belongs to exactly one bucket; a missing facet
uses a visible unavailable bucket rather than guessing completed/replied or
enrichment-failure detail. Summary counts are returned independently of the
50 visible rows. Until a
sibling ships, the handle implements "no facet": rows render Publish's words,
the elapsed time shows without the "taking longer" label (the threshold arrives
on the facet — Q3 withdrawn), and an `enrolled`/`completed` row reads "Status
unavailable". `Retry batch` is Enrichment's `retryEnrichmentBatchAction` from
`features/outreach/enrichment-actions.ts`, imported by `batch-summary.tsx`.
Its facet returns `retryEligibility = {kind: 'allowed' | 'after' | 'unavailable',
expectedGeneration, reasonCode, retryAfter}`. The action posts `batchId`, that
exact `expectedGeneration` and a fresh idempotency key. The server checks replay
before clearing only the current generation's halt; a retry advances the
generation and appends one new batch event. Generation zero records Publish's
canonical initial outbox UUID, so recovery never invents a batch request identity.
An actual `dispatch_failed` or `role_inactive` work state can expose recovery
without a fabricated paid-attempt row; `after` shows when to retry, and
`unavailable` names the reason. Elapsed time alone only produces "taking longer
than usual" and never enables Retry. Enrichment owns the work-state transitions,
eligibility and generation fencing; Publish renders their result.

`members-view-model.ts` projects `CampaignMembersView` with `summaryLine:
MembersSummaryLine` (the union over screens §A) and `pendingCount`.

**Migration 2 duties (S5's share):** O5 grants `provena_web` on the two reads
and the dismissal command; O12 pgTAP 38 covers them; O7
`MAX_SCHEMA_REVISION` only, as binding alignment §1 requires. Before migration 2
exists, a new web build renders this card unavailable; it does not raise the
web compatibility floor until migration 3.

### 3.6 — S6 · The Launch-gate count (migration 3)

`private.launch_campaign` is replaced with `published_members` counting
`status = 'email_eligible'`; nothing else in the body changes, and Sending's
migration 9 re-creates the function on this text. `private.load_role_outreach_summary`
replaces `published_member_count` with `member_counts_json`
(`{pending, eligible, linkedinOnly, blocked, enrolled, completed}`);
`deriveLaunchGates` (`outreach-setup.ts:442`), `outreach-sending-repository.ts`
and `sending-view-model.ts` move to the new shape; `launch-card.tsx` renders
requirements G3's strings as new values of `gates.published` /
`gates.nonePublished` plus two new keys. Sending's `OutreachSendingView` consumes
`member_counts_json` (alignment §1, migration 3).

**Migration 3 duties:** O7 `MAX_SCHEMA_REVISION` **and** `WEB_MIN_SCHEMA_REVISION`
(shape change read by the shipped web app — deploy database before web); O12
pgTAP `39_launch_gate_counts_email_eligible.test.sql`, which stays green after
migration 9.

### 3.7 — S7 · The HeyReach export (migration 6)

**Storage.** Bucket `heyreach-exports` is private, accepts `text/csv` up to
5 MB, and has **two** `storage.objects` policies:
`heyreach_exports_member_insert` and `heyreach_exports_member_select`.
There is **no Member UPDATE or DELETE policy and no action cleanup**, even
after a definite refusal or a losing replay. A `NOT EXISTS(file_artifacts)`
delete predicate would itself race a metadata commit; the design does not rely
on that predicate to make deletion safe.

`private.authorize_heyreach_export_object(p_auth_user_id, p_object_path,
p_operation text) returns boolean` supports exactly `insert` and `select`.
It parses `<companyId>/<roleId>/<artifactId>/heyreach-v1.csv` as three valid
UUIDs and the literal basename, checks the active Member pair and actual
Role/Company association, then applies the operation rule. Insert requires an
eligible, non-archived Role under an active Company and no artifact already
using the UUID/path. Select requires a committed `file_artifacts` row and
matching `exports` row on that Role; archived Role history remains readable.
Unreferenced uploads are not Member-readable. Policies also constrain
`bucket_id = 'heyreach-exports'`; the helper's full-signature grant is limited
to the Storage policy caller. Upload uses the SSR client with `upsert: false`.

**Request and artifact identities are different.** `app.exports` gains
`idempotency_key uuid not null`, `request_hash text not null`, and
`unique (campaign_id, idempotency_key)`. The request hash is sha256 of the
canonical `{roleId, scope, formatVersion: 1}` document, with exact-key validated
scope; it never includes the current unexported set. Every Server Action
invocation mints a **fresh** artifact UUID, independent of the request key,
and uploads to `<companyId>/<roleId>/<artifactId>/heyreach-v1.csv`. It never
overwrites a prior invocation's path. Replay returns the original export and
original artifact, even if people have since been exported, suppressed, edited
or newly published. The immutable artifact's own sha256 identifies its bytes.

**Rendering.** `renderHeyReachCsvV1(rows)` in
`packages/domain/src/heyreach-export.ts` — header row, RFC 4180 quoting,
UTF-8, columns `first_name, last_name, linkedin_url, company, position,
location`. Rows come from `private.load_heyreach_export_candidates(actor pair,
p_role_id, p_scope jsonb)`, scope `{"kind":"campaign"} | {"kind":"batch",
"batchId"} | {"kind":"member","membershipId"}`, applying E1/E2/E10 and returning
the canonical URL or `skipped_reason = 'no_linkedin_url'`.

**Command, in the order the network rule forces:**

1. `private.load_heyreach_export_replay(actor pair, p_role_id, p_scope jsonb,
p_idempotency_key)` validates identity and scope, derives the canonical request
   hash and checks the existing key **before reading current eligibility**.
   Outcomes: `replayed` with the original export/artifact, `idempotency_conflict`,
   `not_created`, `role_not_found`, `invalid_request`, `actor_forbidden`.
   A matching committed export remains readable after Role archive. This is
   an optimization, not the serialization barrier: the commit repeats it.
2. On `not_created`, the action reads the candidate snapshot, renders it once,
   computes sha256/size and uploads under its fresh UUID with `upsert: false`
   (`apps/web/src/server/heyreach-export-storage.ts`). If all rows are skipped,
   return `nothing_to_export` without an upload. Names and other CSV cells
   describe this read's snapshot; `linkedinUrlSnapshot` pins the matching key.
3. `private.create_heyreach_export(actor pair, p_role_id, p_scope jsonb,
p_members jsonb, p_artifact_id, p_object_path, p_sha256, p_size_bytes,
p_idempotency_key, p_correlation_id)` — `p_members` is
   `[{membershipId, linkedinUrlSnapshot}]` only. It follows §5's common lock
   order for its Company, Role, campaign, people and memberships, skipping
   the Brain/candidacy ranks it does not use. The campaign lock serializes
   both same-key and overlapping different-key exports. After that lock it
   checks replay/hash **before current eligibility**, then rechecks lifecycle,
   scope, selected statuses, prior export rows and normalized LinkedIn URLs
   after all required locks. A different-key overlapping automatic export
   therefore returns `stale_selection` or `nothing_to_export`, not duplicate
   rows. New rows entering the scope also make the uploaded snapshot stale.
   Membership-ID set or URL drift returns `stale_selection`. Artifact ID,
   path, company/Role association, hash format, byte limit and canonical scope
   are validated in SQL; browser input never supplies artifact bytes or identity.
   On success the transaction inserts
   `file_artifacts` (`purpose = 'heyreach_export'`, `retention_class =
'engagement'`, `scan_status = 'succeeded'`), `exports` (`format_version =
1`), `export_rows`, and the audit `campaign.members_exported` (export id,
   row count). Outcomes: `created`, `replayed`, `idempotency_conflict`, `stale_selection`,
   `nothing_to_export`, `role_not_found`, `invalid_request`, `actor_forbidden`.
4. **Nothing deletes the upload.** A refusal, losing concurrent replay or crash
   can leave an unreferenced, unreadable object. This is accepted residue;
   no sweeper or retention deletion is implemented by this slice. A database
   exception is an unknown commit outcome, never evidence that nothing was
   exported: re-run the protected replay read. A committed result returns its
   original download; if resolution is unavailable, keep the request key and
   show `export-outcome-unknown` with safe Retry. A later invocation uses a
   fresh upload only if replay is still `not_created`. Parallel invocations
   never alter one another's objects.

**Implementation clarification — 2026-09-07 (PUB-07/M6).** The prepared
function-only repository consumes one row per replay/create read with
`outcome` and nullable `receipt_json`, and one row per candidate read with
`outcome` and nullable `snapshot_json`. These JSON documents use the existing
strict application receipt/snapshot shapes; refusals carry null payloads.
The argument lists above remain authoritative: neither a caller-supplied
request hash nor CSV cells go to SQL. Create receives only the immutable uploaded
artifact metadata and the exact membership/normalized-URL snapshot. SQL derives
the canonical request hash and rechecks the complete eligible set and matching
URLs under the prescribed locks; names and other CSV cells remain the original
read's snapshot. A created result must identify that invocation's artifact and
row count. Replay returns its original artifact, which may differ from a losing
invocation's upload. Only explicit PostgreSQL serialization/deadlock aborts may
retry the same command; ambiguous results resolve through the protected replay.

M6 also owns `private.load_heyreach_export_download(p_member_id uuid,
p_auth_user_id uuid, p_role_id uuid, p_export_id uuid)`, an active-pair,
read-only committed export/artifact association read. It returns one row with
`outcome` and nullable `descriptor_json`: `loaded` carries exactly
`{exportId, companyId, roleId, formatVersion: 1, artifact}`; `artifact` is
`{artifactId, objectPath, sha256, sizeBytes}`. `not_found`, `actor_forbidden` and
`invalid_request` carry null. The original request scope is not stored in M6
and cannot be reconstructed from its hash or rows, so download uses this
committed descriptor rather than a replay receipt. Existing archived history
remains readable. The M6 grants/catalogue include this full signature; no new
migration position or table is introduced.

The M6 export-history function returns a `loaded`/null `row_json` header
followed by its strictly typed history rows, newest `created_at`, then ID,
descending; a refusal has only its null header. Its repository receives the
Role ID from the Members coordinator's protected base result, alongside the
actor pair, on the same read-only transaction handle. Enrichment and Sending
facet query shapes remain unchanged. The Storage helper uses only validated
committed descriptors and actual bounded streamed bytes. The M6 source now composes
the repository and SSR helper through the guarded action and attachment route;
the filename derives from protected Role title/export time, never browser metadata.
PUB08 still owns the sheet/control. This source wiring is not proof of actual
M6 SQL/Storage enforcement; the local acceptance gates remain required.

**Download.** `apps/web/src/app/(workspace)/roles/[roleId]/outreach/exports/[exportId]/route.ts`:
`requireActiveMember` (redirects on failure, fine for an `<a>`); 404 when the
export is not on this Role; the SSR Supabase client downloads under the select
policy; the response **streams** with `Content-Type: text/csv`,
`Content-Disposition: attachment; filename="heyreach-<role-slug>-<date>.csv"`,
`Cache-Control: private, no-store`. No signed URL is ever minted.

**Migration 6 duties (S7's share):** O14 for the two new `exports` columns and
the unique constraint; O5 full-signature web grants on the replay read, candidate
read, export command and export history, plus the Storage authorization helper;
O13
one `storageBuckets` entry `{ "name": "heyreach-exports", "disposition":
"exported" }` in `infrastructure/backups/production-classification.json` (the
gate is exact database/Storage coverage) — no new table; O7
`WEB_MIN_SCHEMA_REVISION`; O12 pgTAP `42_heyreach_export.test.sql` — scope
rules including the bounced-member single scope, `stale_selection`, replay
before eligibility, conflict, snapshot equality and scoped operation authorization.
The authenticated Storage integration/Playwright tests prove committed and
unreferenced access rules, refusal of overwrite/delete, replay preserving bytes,
and a download after a lost commit response. Worker-foundation exercises parallel
same-key and different-key overlapping exports. pgTAP inspects the policy
catalogue; an authenticated Storage request proves its actual enforcement.

### 3.8 — S8 · The Members card, the Publish dialog, the export sheet

**Placement.** `outreach/page.tsx` adds `loadCampaignMembersData(roleId)` to its
`Promise.all`. `features/roles/components/outreach-screen.tsx` stays where it
is and loses `PublishDialog`, `LiveMembersTable`, `PUBLISHED_RESULTS`,
`LIVE_MEMBERS` and `placeholderStateFor`; the fixture `SuppressionDialog` stays
until Sending's card lands.

**Component tree** (`features/outreach/components/`):

```
members-card.tsx                 Card · Badge · Button · Alert · Skeleton
├─ members-summary-line.tsx      union → one line; Badge; aria-live="polite"
├─ batch-summary.tsx             Alert · Collapsible · Button (imports retryEnrichmentBatchAction)
├─ members-table.tsx             Table · Badge · Button — server-side pages of 50
│  └─ member-row-status.tsx      Badge + words from the closed maps
├─ batches-disclosure.tsx        Collapsible · Table · Skeleton · Alert
├─ exports-disclosure.tsx        Collapsible · Table · Button
├─ members-refresher.tsx         client
└─ members-unavailable-card.tsx  Card · Alert · Button
publish-dialog.tsx               Dialog · Checkbox · ScrollArea · Skeleton · Alert · Button
heyreach-export-sheet.tsx        Sheet · Table · Alert · Button
```

**The refresher.** `router.refresh()` every 20 s while `pendingCount > 0`,
**paused while any dialog or sheet is open**; Collapsible and pagination state
are client state and survive a refresh; the summary line is the live region and
focus is never moved. Playwright asserts focus after a tick.

**Server Actions** (`members-actions.ts`, `members-action-state.ts`):

| Action                                 | Boundary                                                                                | Outcome → `en.json` code                                                                                                                                                                                                                                                                                                                                                                                                                 |
| -------------------------------------- | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `loadReadyPoolAction`                  | `roleId: z.uuid()`                                                                      | `loaded` → rows; `unavailable` → PS11b                                                                                                                                                                                                                                                                                                                                                                                                   |
| `publishCampaignMembersAction`         | `roleId`, `candidacyIds: z.array(z.uuid()).min(1).max(500)`, `idempotencyKey: z.uuid()` | `published`/`replayed` → `published`; `client_review_required` → `client-review-required`; `role_brain_not_approved` → `brain-not-approved`; `campaign_not_found` → `no-campaign`; `check_unavailable` → `check-unavailable`; `idempotency_conflict` → `idempotency-conflict`; `nothing_published` → `nothing-published`; unresolved transport outcome → `publish-outcome-unknown`, preserve key/selection; `actor_forbidden` → redirect |
| `createHeyReachExportAction`           | `roleId`, `scope` (discriminated union), `idempotencyKey: z.uuid()`                     | `created`/`replayed` → `exported`; `idempotency_conflict` → `export-idempotency-conflict`; `stale_selection` → `export-stale`; `nothing_to_export` → `export-empty`; definite upload failure → `export-failed`; unresolved database outcome → `export-outcome-unknown`, preserve key for Retry                                                                                                                                           |
| `dismissPublicationBatchSummaryAction` | `batchId: z.uuid()`                                                                     | `dismissed`                                                                                                                                                                                                                                                                                                                                                                                                                              |

All visible strings are `Product.Outreach.members.*` keys.

---

## 4. How it all connects

### 4.1 One batch, from confirm to the Launch card

| #   | What happens                                                                                                                           | System         |
| --- | -------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| 1   | `loadReadyPoolAction` returns the pool with suppressed rows marked.                                                                    | S1             |
| 2   | Confirm posts ids + key; `publish_campaign_members` locks, checks, writes batch → memberships → transitions → checks → outbox → audit. | S2 · S3        |
| 3   | The action revalidates; the card shows _0 of 26 resolved_; the refresher starts.                                                       | S5 · S8        |
| 4   | `dispatch-outbox-v1` publishes within a minute; `enrich-publication-v1` (Enrichment) reloads the batch's members by id.                | shipped · seam |
| 5   | Members resolve; the refresher re-reads; rows and counts update; a halted batch shows _Retry batch_.                                   | seam · S5      |
| 6   | The Launch card's third row reads _22 with a verified email_.                                                                          | S6             |
| 7   | The CPL exports; a stored file and rows exist; rows read "exported to HeyReach".                                                       | S7             |

### 4.2 Seams to work already shipped

| Seam                    | Contract                                                                                                                           |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| **Client review**       | Read-only comparison of two pointers.                                                                                              |
| **Role Brain approval** | Read-only; the same join `save_campaign_sequence` uses.                                                                            |
| **The launch gate**     | One count in migration 3; Sending re-creates on that text in 9.                                                                    |
| **Suppression**         | Migration 1 fixes the reason; 2 repairs normalized reverse matching and common root/person locking; Sending 11 extracts that body. |
| **The pipeline**        | Membership-sourced transitions; guard in migration 2; seed and pgTAP 06 updated with it.                                           |
| **The outbox**          | One registry entry; the generic-dispatcher test's name list grows.                                                                 |
| **The Outreach page**   | A third loader; per-card unavailable states.                                                                                       |

### 4.3 Seams to work not yet built

| Seam                   | Exposed by Publish                                                                                                                                                                                                                                                                      | Consumed from them                                                                                                        |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| **Contact Enrichment** | The event and envelope; batch + `pending_enrichment` members; `publish`-phase safety rows with sha256 hashes (one convention); the `blocked_reason` list; the promise never to touch status columns again; `campaign_publication_batches` as a table Enrichment may extend (halt pair). | `load_enrichment_member_facets`; `pending_slow_after_minutes`; `retryEnrichmentBatchAction`; the product figure.          |
| **Sending**            | `email_eligible` members; the gate count and `member_counts_json`; publication order; three `blocked_reason` values; row copy.                                                                                                                                                          | `load_member_sending_facets` incl. the unmatched count and "not sending" line; `launch_campaign` re-created on S6's text. |
| **Candidates tab**     | `create_heyreach_export` with member scope; S3's guard.                                                                                                                                                                                                                                 | Nothing.                                                                                                                  |
| **Sourcing (Owner A)** | Nothing.                                                                                                                                                                                                                                                                                | A stated LinkedIn normal form; until then S1/S2 normalise on read in SQL.                                                 |

---

## 5. The publication transaction in detail

The shared lock contract is owned by [architecture alignment](../outreach/arch-alignment.md).
No command acquires an earlier rank after a later one or upgrades a lock it
already holds. UUID order applies within a table unless a composite order is
named. Identity-only pre-reads may discover the set to lock, but never decide
eligibility. A changed discovered set causes a bounded whole-transaction retry
before mutation; exhausting that retry returns unavailable, never a partial write.

Publish's subset is: active Member `FOR SHARE` → Company `FOR SHARE` → Role
`FOR SHARE` → Role Brain `FOR SHARE` → campaign `FOR NO KEY UPDATE` → all
affected `app.people` rows UUID-sorted `FOR NO KEY UPDATE` → safety subjects
sorted by `(company_id, subject_kind, subject_key)` → candidacies UUID-sorted
`FOR UPDATE` → any contact-method/member rows needed by the write. Skip unused
ranks; all descendant reads are repeated after the locks. Company suppression
mutations take the Company row `FOR NO KEY UPDATE` **from the outset**, then
the same sorted people/safety/descendant order. This conflicts with Publish's
Company `FOR SHARE` while permitting unrelated read-side operations. It also
works when no safety-subject row exists yet. A global address invalidation takes
Person → contact method → affected memberships and never acquires a Company,
Role, Brain or campaign lock afterwards. Enrichment and Sending use the full
alignment order, including their intervening domain/inbox/ledger ranks.

The Role-before-campaign order matches the archive trigger; Brain-before-campaign
matches the current approval/draft path. Future Owner A lifecycle/identifier
writers must preserve the common root/person order. No lock is held across
Storage, Inngest or provider I/O.

1. Check the actor with `FOR SHARE`; validate bounded, distinct UUIDs and key.
2. Discover and acquire the Company/Role/Brain/campaign lock set in that order.
   The campaign lock serializes every same-campaign publication, including
   requests with disjoint candidate selections.
3. **Authoritative replay lookup now**, on `(campaign_id, idempotency_key)`;
   matching request hash returns the original batch/exclusions before current
   gates or candidate eligibility. A different hash returns `idempotency_conflict`.
4. Re-read lifecycle, exact-current Brain approval and review under the held
   root locks. A reviewed version must be non-null and equal current; null/null
   returns `client_review_required`. Gate refusals follow C1's order.
5. Lock people, upsert/lock their normalized safety subjects in the common order,
   then lock candidacies. Re-read requested Role/person associations; any
   missing or cross-Role candidacy returns `invalid_request` for the whole batch.
6. Per candidacy, run `find_person_suppression` and check state/membership.
   Every requested ID gets one safety-check row. If none is eligible, append
   the attempt audit and return `nothing_published` without a batch/outbox.
7. Otherwise batch → memberships → transitions (membership-sourced; any
   non-`transitioned` result rolls back) → checks → outbox → audit → `published`.

Checks are inserted once: step 6 writes them immediately only on the all-excluded
path; the successful path writes its collected decisions in step 7. This retains
the canonical write order of §3.2.

Two identical same-key calls return `published` then `replayed`; different
keys with overlap return the first success then per-person `already_published`.
If a copy/Brain/lifecycle change commits first, Publish re-reads it and refuses;
if Publish holds the root locks first, its batch commits before that later change.
Similarly, suppression committed first excludes the person; publication committed
first is followed by the corrected normalized suppression cascade. This is
serialization of two authorized acts, not a promise that every concurrent call
must return the same refusal. Publish does not accept or increment a browser
campaign `lock_version`.

---

## 6. Failure and degraded behaviour

| Failure                                               | Persisted state                                                                                   | UI                                                                                            |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Review pointer behind current                         | nothing                                                                                           | PS3 / dialog refusal, verbatim                                                                |
| Suppression helper raises                             | nothing                                                                                           | `check_unavailable`, dialog stays open                                                        |
| Some candidacies ineligible                           | batch + eligible members; `excluded_json`                                                         | PS16/PS17; Batches disclosure                                                                 |
| All ineligible                                        | safety checks + audit; retried → a second pair                                                    | "Nothing was published" + list                                                                |
| Double submit                                         | campaign lock serializes replay before gates/eligibility; one batch                               | identical success                                                                             |
| Same key, new selection                               | nothing                                                                                           | `idempotency-conflict`                                                                        |
| Outbox row never publishes                            | dead-letter after 8 attempts / 24 h → `operator_tasks`; members pending                           | elapsed shown; operator task                                                                  |
| Event published before `enrich-publication-v1` exists | outbox row `published`; Enrichment's durable batch-work recovery observes undelivered/failed work | factual work failure and generation-fenced _Retry batch_; elapsed alone remains informational |
| Account-level enrichment halt                         | halt pair and retry generation on the batch (Enrichment)                                          | "Batch failed" + exact facet retry eligibility                                                |
| Export upload fails                                   | nothing                                                                                           | PS38                                                                                          |
| Export selection changed before insert                | `stale_selection`; fresh unreferenced upload retained, no export row                              | PS38 "try again"                                                                              |
| Crash between upload and insert                       | one unreferenced upload, unreadable by Members                                                    | Retry checks key first and uses a fresh path only if needed                                   |
| Metadata commit response lost                         | commit may have succeeded; object is never removed                                                | replay resolves original export; unresolved → PS38a, same key                                 |
| Parallel same-key export                              | one export; losing invocation's fresh upload may remain unreferenced                              | original export and bytes replay                                                              |
| Members read fails                                    | —                                                                                                 | `members-unavailable-card`; other cards render                                                |
| A facet port fails                                    | its savepoint rolls back; remaining reads share the same snapshot                                 | Publish's words or explicit unavailable bucket; never guess sibling detail                    |
| Role archived                                         | campaign `archived` by trigger                                                                    | PS8 read-only                                                                                 |

---

## 7. How each layer is tested

| Layer                                                   | What it proves                                                                                                                                                                                                                                                                                                                                                                                                                               | Runs under                    |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| **pgTAP `37_member_blocked_reason`**                    | both checks both ways; dropped columns; `publish` phase; the cascade blocking one member per touched status succeeds                                                                                                                                                                                                                                                                                                                         | `pnpm db:test`                |
| **pgTAP `38_publish_campaign_members`**                 | every S1/S2 outcome; a **three-member** batch; replay/conflict; the exclusion mix; V1-OUT-51 as "only `cpl_approved → published` events, each sourced by its membership"; safety rows for every id; the normaliser vectors; S3 refusing `published` without a membership, with another candidacy's membership, and with a membership from another Role; publish then suppress the same person via the LinkedIn pair → `blocked`/`suppressed` | `pnpm db:test`                |
| **pgTAP `06` (edited)**                                 | the `publication_batch` move now refuses; a membership-sourced move succeeds                                                                                                                                                                                                                                                                                                                                                                 | `pnpm db:test`                |
| **pgTAP `39_launch_gate_counts_email_eligible`**        | unmet with pending-only / LinkedIn-only / blocked-only; met with one eligible; `member_counts_json` shape                                                                                                                                                                                                                                                                                                                                    | `pnpm db:test`                |
| **pgTAP `42_heyreach_export`**                          | scopes incl. bounced single scope; `stale_selection`; replay; snapshot equality; the policy function                                                                                                                                                                                                                                                                                                                                         | `pnpm db:test`                |
| **worker-foundation lane** (`scripts/local/verify-*`)   | two concurrent publishes with overlap through the repository (pgTAP is single-session); `check_unavailable` by revoking the helper's owner in a throwaway transaction                                                                                                                                                                                                                                                                        | `pnpm test:worker-foundation` |
| **`@provena/domain` vitest**                            | `renderHeyReachCsvV1` quoting (property test); the normaliser vectors exported for pgTAP; the summary-line derivation; parsers; the transition-guard mirror                                                                                                                                                                                                                                                                                  | `pnpm test`                   |
| **`@provena/application` / `@provena/database` vitest** | port-result → error mapping; exact-key validation of each read; "no facet" behaviour                                                                                                                                                                                                                                                                                                                                                         | `pnpm test`                   |
| **`apps/web` vitest**                                   | zod refusals; view-model union; `member-row-status` for 6 statuses × 5 reasons; the route handler's 404 and headers                                                                                                                                                                                                                                                                                                                          | `pnpm test`                   |
| **Playwright**                                          | `outreach-members.spec.ts`, `publish-candidates.spec.ts`, `heyreach-export.spec.ts` (incl. download), `launch-gate-members.spec.ts`; focus retained across a refresher tick; axe                                                                                                                                                                                                                                                             | `pnpm test:e2e`               |

`outreach-fixture.ts` gains `seedReadyPool(n)`, `seedMembership({status,
blockedReason})`, `seedSuppressedPerson`, `seedExport`. The seed's
`cpl_approved` candidates (the fixture entries with that `finalState`) remain
the manual-check pool; their count is not load-bearing.

Revision-4 acceptance cases are mandatory additions to those layers:

- **Publication concurrency (worker-foundation, separate sessions):** identical
  same-key calls return the same batch/exclusions; different selections under
  one key conflict; different-key overlap produces named exclusions. Race a
  sequence save, review withdrawal, Brain edit and Role archive against Publish;
  every result has a valid ordering under §5, with no write from a stale gate.
- **Suppression (pgTAP 38 plus concurrent sessions):** the exact full-URL/canonical
  slug pair in both directions, plus-tag email, publish-then-suppress, and two
  people sharing an identifier at two Companies. All matching members at the
  selected Company are blocked; the other Company is untouched. Test crossed
  multi-person identifier sets against the common lock order. Preserve these
  tests through Sending 11.
- **Review nulls (pgTAP 38 and action tests):** an existing campaign with both
  version pointers null returns `client_review_required`, never a constraint
  exception; the control is disabled using the same complete operand.
- **Exports (pgTAP 42, worker-foundation and authenticated Storage/browser):**
  repeat a successful automatic export after its scope has changed and compare
  original bytes/hash; race same-key requests and different-key overlapping
  campaign/batch scopes; force a metadata commit whose response is lost and
  prove its original artifact remains downloadable. Refuse a changed scope
  under the same key. Every losing invocation retains only its fresh object;
  no path is overwritten/deleted. Direct Member DELETE/UPDATE and SELECT of an
  unreferenced upload fail. Wrong Role/Company path and artifact association
  fail; archived committed history still downloads.
- **One read snapshot (database and web tests):** complete enrichment or enroll
  a member between coordinated read statements and prove all successful reads
  retain the original snapshot. A missing optional function rolls back only to
  its savepoint. Empty/out-of-range pages still return summary counts; missing
  sibling detail contributes one unavailable bucket rather than double counting.
- **Recovery (sibling contract/browser tests):** ordinary 15-minute pending work
  shows a signal with no Retry; persisted dispatch failure can expose Enrichment's
  generation-fenced Retry without an invented paid attempt. Concurrent same-key
  retries replay and stale generations never clear a newer halt.

These are required future checks, not results claimed by this planning revision.

---

## 8. How this decomposes, and how each layer rolls back

| Layer | Migration | Outcome                                                                                                                                                       | Rollback / order                                                                                                        |
| ----- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| 1     | 1         | A blocked member always says why; the cascade stops throwing.                                                                                                 | Forward-only; drops two never-written columns. Revert = a migration re-adding them (never needed).                      |
| 2     | 2         | A batch can be published: root/person serialization, normalized suppression repair, reads, command, source guard, seed + 06 edits and the whole Members card. | Forward-only; MAX only. A web deployed before this migration renders Members unavailable until the database catches up. |
| 3     | 3         | The gate counts email-eligible; `member_counts_json`.                                                                                                         | **Database before web**; `WEB_MIN_SCHEMA_REVISION` enforces it. Revert = redeploy the previous web build first.         |
| 4     | 6         | Exports read, bucket, export command, sheet, route.                                                                                                           | Depends on 2 only. Forward-only.                                                                                        |
| 5     | —         | Facet ports wired to `load_enrichment_member_facets` (7) and `load_member_sending_facets` (13).                                                               | Additive; rows already render without them.                                                                             |

Layer 2 is the critical path (Sending's 9 waits on 3). The Publish action is
not exposed on a hosted environment until `enrich-publication-v1` is registered
— a plan gate. Wave 0 (no migration): the CSV renderer, parsers, summary union,
normaliser vectors.

---

## 9. Risks

| Risk                                                                                            | Mitigation                                                                                                                                                  |
| ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| First product caller of `transition_candidate` and the repository.                              | pgTAP 38 direct; the worker-foundation lane through the repository.                                                                                         |
| Two normaliser implementations (SQL, TS) drift.                                                 | One vector file, run by vitest and pgTAP 38.                                                                                                                |
| Shared-function edit collides with sourcing's `open_candidacy` activation or Sending's callers. | Guard touches only the `published` edge; named in the handoff; 10 and 12 call the replaced function.                                                        |
| A CSV cell HeyReach mis-parses.                                                                 | RFC 4180 property test; verify once against a real import before the pilot export.                                                                          |
| Unreferenced Storage objects after failure, a losing replay or a crash.                         | Fresh immutable paths; no Member read/delete/update of unreferenced uploads, no cleanup or sweeper in scope. Committed artifacts cannot be lost to cleanup. |
| The refresher disturbs an open dialog.                                                          | Paused while any dialog/sheet is open; asserted in Playwright.                                                                                              |

**Non-goals:** un-publish; re-publish; the review queue; enrichment; release,
enrollment and every Sending write; Triage; the Candidates tab; the 90-day
rule; a hit-rate chart; any provider call.

---

## 10. Open engineering questions, with defaults

1. **`nothing_published` non-idempotency** (a retried all-excluded attempt
   writes a second audit + safety rows). _Default:_ accept and state; keeps
   requirements C5.
2. **Unreferenced uploads with no sweeper.** The corrected mechanism deliberately
   retains them, including definite losers, rather than risk deleting a committed
   artifact. They are not Member-readable and do not appear in export history.
   Any later retention cleanup is a separately designed operations change; retries
   never overwrite or delete these objects.

---

## 11. Reconciled architecture amendments

These corrections are now folded into the requirements and screens; they are
not alternative build instructions or reopened product decisions.

| Contract                             | Revision-4 mechanism                                                                                                                               | Status                                                                     |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Published event source               | Membership ID, with batch reachable through the membership; enforced in SQL and TS.                                                                | Requirements V1-OUT-42/44/51, C6 and H2 reconciled.                        |
| Exact-current publication and replay | Common root/person order, campaign serialization before authoritative replay, complete non-null review operand.                                    | Requirements A1/C1/C9 and screens' late refusals reconciled.               |
| Exclusion history                    | Schema-tagged `excluded_json` object on batch; names joined at read, never from private audit payload.                                             | Requirements V1-OUT-46 reconciled.                                         |
| Normalized suppression               | Forward matcher and all-person reverse resolution in migration 2; shared body 1 → 2 → 11.                                                          | Requirements V1-OUT-43 clarified; alignment owns the shared edit sequence. |
| CSV publication and replay           | Fresh immutable upload per invocation, serialized metadata commit, canonical request replay before eligibility, original artifact always returned. | Requirements E3/E4/E8 and screens PS38/PS38a reconciled.                   |
| Storage failure residue              | Insert/select only; no Member update/delete or action cleanup. Unreferenced uploads remain unreadable, without a sweeper.                          | Explicit reviewed mechanism, not a claim that an unknown commit failed.    |
| Enrichment recovery                  | Factual durable work state and exact-generation retry eligibility supplied by Enrichment. Elapsed time alone stays informational.                  | Requirements §4D and screens PS16a reconciled.                             |
| Read consistency                     | One adapter-owned read-only repeatable-read transaction, per-read savepoints, explicit summary envelope.                                           | Requirements D13 and screens summary buckets clarified.                    |
| `nothing_published` attempts         | Safety checks/audit but no batch; repeating this unsuccessful attempt records another attempt.                                                     | Accepted C5 behavior retained.                                             |
| Deploy floor                         | MAX at migration 2, WEB_MIN at 3/6/13 per alignment; before 2 the new Members card is unavailable.                                                 | Binding allocation retained.                                               |

Architecture revision 4 is accepted as the delivery-planning baseline. The
[delivery plan](./plan.md) records tickets and current validation obligations.
Historical reviews retain their evidence boundaries; no product implementation,
migration execution or provider activation is implied by this approval.

## Members ordering implementation clarification — 2026-09-07

[The shared ordering contract](../outreach/member-ordering.md) assigns the
existing protected base-reader extensions to PUB-07/M6 and CE-07/M7; SND-16/M13
preserves the composed result. Each database owner sorts before pagination and
retains M2 authorization/snapshot/summary regressions. PUB-09/PUB-11 consume that
order without client re-sorting or unbounded all-Member hydration. This preserves
signed D16 and the thirteen-migration merge order.

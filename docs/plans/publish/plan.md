# Publish delivery plan

| Field                    | Value                                                                                                                                                     |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status                   | `Active` — PUB-01–12 provider-free implementation and review are complete in the local integrated candidate; external gates remain                        |
| Owner                    | Tharsihan / Engineer B; Publish phase owners assigned in the shared execution state                                                                       |
| Tracking                 | [Outreach — Publish](https://linear.app/provena-os/project/outreach-publish-2588053c8959); [ticket map](../outreach/linear-map.json)                      |
| Target                   | V1 explicit publication, persisted Members reads and immutable HeyReach exports                                                                           |
| Target branch            | `main` after recorded predecessors; historical proposed branches below are not current execution evidence                                                 |
| Verified repository base | Current `origin/main` `1998700e`; local Publish/SND-17–19 candidate parent `b03dcd0d92ad46ba64b49d6511f46dac4c05a03c`                                     |
| Last verified            | `2026-09-10`; provider-free implementation, independent review and persisted route/browser acceptance completed; exact-head rerun follows this checkpoint |
| Review cadence           | Before assignment, after every dependency merge/rebase, at each milestone, and after a failed safety/replay test                                          |

The user approved the reviewed Publish 4, Contact Enrichment 4 and Sending 4.1
architectures as the implementation-planning baseline. The S2 amendment is
settled. The integrator records that approval in the
[shared execution plan](../outreach/execution-plan.md); older unsigned status
lines are not a request to reopen it. This delivery plan has completed integrated
review. Implemented phases are identified from checked code below; their presence
in this plan does not prove a hosted deployment or provider call.

## Outcome

An active Member can explicitly select approved people for one Role, publish the
still-eligible selection once, and see saved progress, exclusions and history
through reloads and failures. Contact Enrichment receives durable intent;
Publishing itself calls no provider. An explicit HeyReach export creates an
immutable private CSV whose original bytes remain downloadable after replay or
an uncertain response. Members status and Launch counts describe stored truth.

### Success measures

- A three-person publish produces one batch, three memberships and three
  membership-sourced Published transitions, one canonical outbox request and
  consistent safety/audit evidence; replay adds none of these again.
- Current Brain/copy review, Role/Company scope and normalized Company
  suppression survive concurrent writers. A refused whole request has no
  membership side effects; all-excluded attempts retain only their truthful
  safety/audit evidence.
- One short database snapshot produces disjoint Members buckets, whole-Role
  counts and optional sibling detail. Missing sibling detail is unavailable,
  not fixture truth or a guessed outcome.
- A lost export commit response cannot lead to overwritten/deleted bytes or a
  false “nothing happened” result. No action cleans up an upload.
- The public Publish action is exposed only with the registered, tested
  Enrichment consumer/recovery seam and truthful failure/Retry presentation.
  Candidate production remains outside this project; local demonstrations use
  synthetic test fixtures only.

## Coordination and sources

The [shared execution plan](../outreach/execution-plan.md) owns the combined
schedule, cross-project ticket mapping and approved baseline. The
[QA runbook](../outreach/qa-runbook.md) owns executable commands, environment
preflight and evidence conventions. The
[execution state](../outreach/execution-state.md) owns actual branches/base SHAs,
leases, PR/ticket links, gate status and the resume record. This document owns
Publish's outcomes, acceptance and handoffs; it does not duplicate the shared
script inventory or claim that planned checks passed.

Authority: [requirements 3](./requirements.md), [screens 3.1](./screens.md),
[architecture 4](./architecture.md),
[settled decisions](../outreach/decisions.md),
[binding alignment 3.3](../outreach/arch-alignment.md) and the
[due-diligence ledger](../outreach/architecture-due-diligence.md).
The [root README](../../../README.md) and checked code establish current
behavior; the [plan lifecycle](../README.md) and
[database contract](../../SUPABASE_IMPLEMENTATION.md) govern execution.

### Current evidence and limits

| Current claim                                                                                                | Checked evidence                                                                                                  | Delivery consequence                                                                                           |
| ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| M1–M3 persist coherent membership publication, protected Members reads and the verified-email Launch operand | Migrations `20260907020840`, `20260907023923`, `20260907051537`; suites 37–39; domain/database adapters           | Preserve replay, suppression and exact-current review behavior. Checked SQL is not hosted deployment evidence. |
| The Outreach route renders database-backed Members data and explicit unavailable states                      | `outreach/page.tsx`, `members-data.ts`, `members-card.tsx`, and their tests                                       | Do not restore fixture Members or substitute guessed values when a protected read fails.                       |
| The public Publish dialog/action is mounted and queues registered Enrichment intent                          | `publish-entry.tsx`, `publish-dialog.tsx`, `members-actions.ts`, registered workflow tests and browser acceptance | Publishing calls no provider; candidate supply and Crust entitlement remain separate.                          |
| M6 persists immutable private HeyReach exports, download descriptors and history                             | `20260907103253_heyreach_export.sql`, suite 42, `heyreach-export-storage.ts`, export actions and route tests      | Preserve fresh non-upsert object identity and committed replay. M9.C4 only corrects the never-exported count.  |
| Enrichment facets and exact-generation Retry are mounted from persisted state                                | `enrichment-facet.ts`, `enrichment-retry.tsx`, `enrichment-actions.ts` and main's provider-free runtime tests     | Provider unavailable/failed/held states stay explicit; no successful contact is fabricated.                    |
| Upstream candidate production and a real Triage destination remain outside the completed Publish base        | Root README and sibling plans                                                                                     | Synthetic fixtures remain test support only; PUB-11 renders persisted Sending truth without claiming Triage.   |

Inspection and clean replay at `931947c018f27f0d46ed9e5c4a2d18d731db603b`
confirm the PUB-12 evidence migration chain through `20260908072000`. The
subsequent SND-17/SND-19 composition base `19dfd6a8` adds
`20260908073000_campaign_sending_state_read.sql`; its current schema values are
MIN `20260828111059`, MAX `20260908073000`, MINIMUM_RUNTIME
`20260908022000`, WEB_MIN `20260908073000`, and WORKER_MIN `20260908072000`.
M9.C4 and the exact export-lineage correction remain present; this checked
state is not hosted deployment evidence.

## Scope and invariants

In scope: Publish's domain contracts, four assigned migrations, Ready read,
protected publication, pipeline source guard, saved batches/dismissal, Members
assembly/UI, eligible-member Launch operand, immutable CSV/export/download and
integration of sibling-owned facets/actions. Public exports cover campaign,
batch and explicit one-member scope, including an explicit bounced-member
choice on Outreach.

Non-goals: candidate creation/review, automatic publish, un-publish/re-publish,
new pipeline states, provider execution, enrichment policy ownership, Sending
controls, Triage UI/classifier, live HeyReach upload, identity editing, the
Candidates drawer implementation or an orphan-upload sweeper.

The following survive every intermediate PR:

1. Publish gates are active Member, active Company/live Role, existing
   non-archived campaign, exact current Brain approval and complete non-null
   current client-review equality. Warm-up, the header checklist and a paused
   campaign are not extra Publish gates.
2. Every input is runtime validated; cross-Role candidacy input refuses the
   whole request. Suppression is per Company and resolves every normalized
   matching Person, in both directions. No identity merge/backfill is invented.
3. Database intent precedes every durable handoff; no provider/network call
   occurs inside a transaction. Events carry identifiers only.
4. Publish sources each pipeline event by its membership, not the batch. It
   moves only `cpl_approved → published` and creates no sourcing/review command.
5. Same-key replay uses canonical input identity before mutable gates. A changed
   selection/scope conflicts. `nothing_published` has no batch identity, so a
   repeated all-excluded attempt truthfully adds another safety/audit attempt.
6. The database coordinator owns one read-only repeatable-read transaction,
   sequential reads on its same query handle and per-read savepoints. A failed
   optional function does not poison the whole snapshot or open another handle.
7. Enrichment owns work generations, policy, failure vocabulary and Retry.
   Sending owns enrollment/control/observation state. Their absence is explicit.
   The current-day authorization gate precedes every Sending activation and
   the release worker owns every lead push; enrichment starts after Publish.
8. Export request identity and artifact identity differ. Check committed replay
   before eligibility or upload; each required upload uses a fresh UUID with
   `upsert: false`, while replay returns the original artifact. Member Storage
   policies permit INSERT/SELECT only. No DELETE,
   UPDATE, cleanup, signed public URL or automatic export is introduced.
9. Product/accessibility copy uses `Product.Outreach.members.*` in `en.json`,
   semantic design tokens and existing primitives. Inspect the nearest app
   instructions and installed Next.js guides before implementation touches an
   app; this plan does not waive them.

## Delivery graph

`M1…M13` below mean **logical migration positions** in alignment, not the M1…M7
mockup decisions in `decisions.md`, and not future timestamped filenames. Root
maps external migration predicates to sibling ticket IDs in the execution plan.
Every phase includes its own tests and documentation. The read/dialog/export
preparation phases are reviewable before public mutation exposure; no temporary
product API or bypass is allowed to bridge a missing consumer.

```text
PUB-01 ──► PUB-02(M1) ──► PUB-03(M2) ──┬─► PUB-04(M3)
                                      ├─► PUB-05 ──► PUB-06 ──┐
                                      │          └─► PUB-09 ──┼─► PUB-10
                                      └─► PUB-07(M6) ──► PUB-08
M4 + complete Enrichment worker/recovery + M7 ─────────► PUB-09
M13 + Sending read contract ──────────────────────────► PUB-11
PUB-04 + PUB-08 + PUB-10 + PUB-11 ─────────────────────► PUB-12
```

The diagram expresses semantic dependencies. Migration merge admission remains
strictly M1 → M2 → … → M13, so PUB-07 waits for M5 to merge even though its
functional prerequisite is M2 alone. M4/M5 preparation and disjoint application
work may proceed while Publish UI work proceeds; DDL/catalogue merges serialize.

| ID     | PR-sized outcome                                            | Proposed branch                     | Required base/prerequisites                                                                      | Migration / pgTAP                       | State                                                  |
| ------ | ----------------------------------------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------ | --------------------------------------- | ------------------------------------------------------ |
| PUB-01 | Pure publication/read/CSV contracts and conformance vectors | `feat/publish-contracts`            | Approved integrated baseline                                                                     | —                                       | Done on main                                           |
| PUB-02 | Coherent blocked member and suppression foundation          | `feat/publish-blocked-reasons`      | PUB-01; M1 merge slot                                                                            | M1 / 37                                 | Done on main                                           |
| PUB-03 | Protected Publish/replay and complete base read contract    | `feat/publish-protected-command`    | PUB-02; M2 merge slot                                                                            | M2 / 38; existing 06 updated            | Done on main                                           |
| PUB-04 | Verified-email Launch operand and compatible summary        | `feat/publish-launch-eligibility`   | PUB-03; M3 merge slot                                                                            | M3 / 39                                 | Done on main                                           |
| PUB-05 | Persisted Members card and read-only unavailable states     | `feat/publish-members-read`         | PUB-03                                                                                           | —                                       | Done on main                                           |
| PUB-06 | Ready selection and complete dialog interaction             | `feat/publish-selection-dialog`     | PUB-05; PUB-01 contracts                                                                         | —                                       | Done on main                                           |
| PUB-07 | Immutable export command, Storage and download boundary     | `feat/publish-immutable-export`     | PUB-03; M5 merged for M6 admission                                                               | M6 / 42                                 | Done on main                                           |
| PUB-08 | Export sheet, history and explicit one-member action        | `fix/publish-heyreach-count`        | PUB-05, PUB-07; M9.C4 follows M9.C3 for its correction                                           | M9.C4 correction; existing 42/UI suites | Integrated in the PUB-12 candidate base                |
| PUB-09 | Enrichment facet and exact-generation Retry integration     | `feat/publish-enrichment-status`    | PUB-05; M4/M7 plus complete consumer/recovery predicates                                         | —                                       | Done on main                                           |
| PUB-10 | Coherent public Publish action and durable result recovery  | `feat/publish-candidates`           | PUB-04, PUB-06, PUB-09; Enrichment handoff ready                                                 | —                                       | Integrated in the PUB-12 candidate base                |
| PUB-11 | Full Sending facet and truthful dependent controls          | `feat/pub11-sending-member-binding` | PUB-05; integrated with accepted corrections at `931947c018f27f0d46ed9e5c4a2d18d731db603b`       | —                                       | Integrated in the PUB-12 candidate base                |
| PUB-12 | Integrated acceptance, recovery and operating handoff       | `feat/pub12-publish-completion`     | PUB-04, PUB-08, PUB-10, PUB-11; exact integrated base `931947c018f27f0d46ed9e5c4a2d18d731db603b` | —                                       | Local proof and review complete; PR #386 merge pending |

The pgTAP allocation reflects the completed main integration: existing suite
36 is occupied, so alignment 3.3 retains planned suites 37–50.
Publish owns 37/38/39/42 and preserves existing suite 36. Logical migration
positions, compatibility-floor positions and the four build waves are unchanged.
M9.C4 reserves exact timestamp `20260908024000` for the forward correction that
adds the exact campaign-wide count of current LinkedIn-only memberships that have
never appeared in an export row. It extends existing suite 42 and UI/E2E coverage,
raises MAX and WEB_MIN only, and is neither a new phase nor M14. It cannot merge
until M9.C3 is on main and does not make the pending projection live by itself.

### Branch/base policy

- Before a phase starts, the integrator records its actual base branch/PR,
  full 40-character SHA, dependency merge SHAs and owner in execution-state.
  A proposed name or “latest main” is not an executable base instruction.
- The verified planning SHA dates evidence; it does not substitute for a future
  phase base. By default a phase starts from `main` after its listed dependencies
  and accepted planning change have merged; root records any explicit stacked
  exception. No future SHA, branch, PR or issue is invented here.
- A stacked PR targets its immediate actual predecessor. A phase with fan-in
  starts from the integrator's recorded combined tip; other prerequisites remain
  explicit predicates. Root owns integration and resolves overlapping changes.
- Rebase/reverify after a material base or protected-function change. Regenerate
  projections and re-run affected tests against the resulting branch, not a
  screenshot or passing run from the old base.
- Preserve unrelated uncommitted work and `.claude/`. Stage only owned paths
  when Git actions are separately authorized. This plan performs no Git action.

### Cross-project readiness predicates

| Predicate                                       | Evidence required before consumption                                                                                                                                            | Consumer                                                                      |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| M4 work contract ready                          | Generation-zero references Publish's canonical initial outbox UUID; runtime event/result schema and actual-call ownership agreed                                                | PUB-03 integration tests; PUB-09                                              |
| Enrichment consumer/recovery ready              | `enrich-publication-v1` and child registered in the selected composition; generation-bound parent/child recovery, terminal halt and retry paths pass synthetic end-to-end tests | PUB-09; mandatory public-action gate at PUB-10                                |
| M7 Enrichment facet ready                       | Same supplied query handle; durable work/halt/retry eligibility and reason/threshold fields validated; current-generation Retry action available                                | PUB-09                                                                        |
| M5 merged                                       | Shared migration lane has advanced through M5; not an additional export product dependency                                                                                      | PUB-07's M6 merge admission                                                   |
| M9 replacement survives M3                      | Sending replaces Launch on M3's exact text and preserves eligible-member assertions                                                                                             | Regression handoff from PUB-04 to Sending                                     |
| M11 replacement survives M1/M2                  | Normalized all-Person Company cascade and common locks preserve Publish suites 37/38                                                                                            | PUB-12 integration regression                                                 |
| M13 Sending facet ready                         | Sole full reader, same supplied handle, summary on empty pages, successor rule and unavailable identity/history/Triage states                                                   | PUB-11                                                                        |
| Candidates drawer owner accepts export contract | Owner A / Candidates UI owner receives single-member action/schema and tests; no drawer work enters this project                                                                | PUB-08; non-blocking external handoff                                         |
| Upstream candidate producer ready               | Feature-owned protected candidate/review workflow, separately delivered                                                                                                         | Required for real operational use; never replaced by synthetic product writes |

## Concurrency and resource leases

| Path/resource                                                                                                             | Writers                                   | Lease and handoff                                                                                                                                                                                          |
| ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Publish domain/application/database modules named below                                                                   | PUB-01/02/03/07                           | Split pure CSV preparation from publication modules; a later phase waits for the public export/type contract to land. No simultaneous edits to one module.                                                 |
| `supabase/migrations`, suite numbering, schema revision constants, `schema.prisma`, catalogue/grants/classification files | PUB-02/03/04/07 plus siblings             | One root-assigned DDL lease at a time. Mint timestamps only at the actual merge slot; regenerate on the then-current base. Each migration carries all database obligations.                                |
| `private.apply_company_suppression`                                                                                       | PUB-02 → PUB-03 → Sending M11             | Preserve replacement chain M1 → M2 → M11 and re-run predecessor assertions after each replacement. No forked helper/body.                                                                                  |
| `private.transition_candidate`, seed and candidate-transition fixtures                                                    | PUB-03; future upstream/Sending consumers | Publish owns only Published guard; lock the shared function/fixture lease and coordinate any concurrent source caller.                                                                                     |
| `outreach-sending-repository.ts`, `outreach-setup.ts`, `sending-view-model.ts`, `launch-card.tsx`                         | PUB-04; Sending                           | Serialize M3 shape change before Sending's M9 replacement. Handoff exact operands and regression suite.                                                                                                    |
| `members-*`, `batch-summary.tsx`, `publish-dialog.tsx`, export UI/actions                                                 | PUB-05/06/08/09/10/11                     | Publish owns product assembly; siblings supply ports/actions. PUB-06 and PUB-08 may run concurrently on separate dialog/sheet files after PUB-05; defer shared card/action edits to the integrating owner. |
| `apps/web/messages/en.json`, package exports, outbox registry/tests                                                       | Multiple phases/siblings                  | Lease by namespace/entry; serialize actual file edits. No lockfile/package/toolchain change expected.                                                                                                      |
| `apps/web/e2e/outreach-fixture.ts`, seed/catalogue fixtures                                                               | PUB-02/03/04; Enrichment M4; Sending M9   | Synthetic data only; preserve membership source/version coherence and earlier tests. One writer at a time, explicit successor handoff.                                                                     |
| Local Supabase, Storage, Docker, fixed web/workflows/Inngest ports                                                        | All server-backed validation              | Shared QA lease before reset/start; prove disposable local target using the shared runbook. Serialize foundation, Storage and browser runs; stop only owned processes.                                     |
| Browser/computer-use session and screenshot output                                                                        | Visible phases                            | Reserve the server-backed state; use synthetic identities. Record viewport/state/expected-versus-observed result; do not modify another tester's session.                                                  |
| Shared execution/QA/state docs, root README/AGENTS/PRD boundary updates                                                   | Root integration owner                    | Phase owners report precise required edits and evidence; root serializes shared documentation. This plan author edits only this file.                                                                      |

Wave 0 PUB-01 work can run alongside sibling pure contracts/fakes. After PUB-03,
PUB-04 and PUB-05 can prepare in parallel under distinct path leases. PUB-06,
PUB-07 and sibling worker work can prepare concurrently; M6 still waits its
merge position. PUB-08 and PUB-09 can proceed on separate sheet/facet files,
then PUB-10 integrates the public mutation. PUB-11 preparation can use a typed
unavailable port earlier, but production wiring waits for M13. Parallel
preparation never authorizes parallel migrations, resets or shared-file edits.

## Phase details

The ticket bodies below are historical acceptance records. Unchecked boxes and
fixture-removal instructions preserve the contract used to deliver completed
phases; they do not override the current status table or evidence above. For
remaining work, use exact commands and preflight from the shared QA runbook.
Playwright assertions and computer-use inspection complement one another; a
screenshot alone cannot prove database authorization or transaction safety.

### PUB-01 — Pin publication, read and CSV contracts

**Outcome:** A framework-free contract/conformance pack lets command, renderer
and sibling integration work begin without disagreeing on vocabulary or shapes.

**Depends on:** Approved integrated planning baseline; no migration prerequisite.

**Base branch/PR:** Recorded approved integration tip. **Base SHA:** Record at
assignment in execution-state before work; not yet assigned.

**Owned paths and resources:** New `packages/domain/src/campaign-membership.ts`,
`packages/domain/src/heyreach-export.ts`; Publish's application DTO/port exports;
coordinated summary/action model types and shared SQL/TS normalizer vectors.

**Acceptance criteria:**

- [ ] Closed membership/blocked reasons, canonical schema-tagged exclusions,
      exact-key export scope and request identity reject malformed/unknown fields.
- [ ] CSV v1 uses the six settled columns, UTF-8 and RFC 4180 quoting; property
      cases cover commas, quotes, CR/LF, Unicode and empty optional cells. No email
      address or extra provider metadata is included.
- [ ] Summary buckets are disjoint; no facet, incompatible base status and
      unknown Sending state have an explicit unavailable projection.
- [ ] Shared normalizer vectors include full LinkedIn URL/canonical slug,
      percent/query/case variations, normalized emails and plus tags. Preserve
      the existing suppression normalizer's plus-tag stripping; infer no new
      identity-merging behavior.
- [ ] Sibling facet/action inputs retain their owning layer and same-handle
      database requirement. Only public package exports cross boundaries.

**Validation:** Domain property/vector tests, application schema/refusal tests,
TypeScript/public-export and dependency-boundary checks. No database or provider
claim follows from a pure model test.

**Exit and handoff:** Reviewed DTOs/vectors and example unavailable results;
Enrichment/Sending acknowledge the port seam without implementation being
claimed. This is Wave 0 preparation, not public product exposure.

**Risk / rollback:** Contract drift; revert unused additive contracts before
consumers, otherwise change them through a coordinated compatible successor.

### PUB-02 — Make blocked memberships coherent (M1)

**Outcome:** Company suppression can block an existing member without violating
its reason/selection constraints; every blocked reason has one typed meaning.

**Depends on:** PUB-01; exclusive M1 DDL/catalogue/fixture lease.

**Base branch/PR:** PUB-01 or the recorded integration tip containing it.
**Base SHA:** `c8caeee4003eb0e53da458661257d749bc744648` (recorded
PUB-02 assignment base; merged outcome `a14ed0b0845ab9aadccbefc8fa23ca8c9ae11af4`).

**Owned paths and resources:** M1 migration and pgTAP 37; membership domain
mirror; `schema.prisma` projection and required catalogue/classification/revision
assets; only fixture writes affected by the removed personalization fields.

**Acceptance criteria:**

- [ ] Checks enforce the closed blocked reason and `email_bounced` → cleared
      selected contact, in both valid and invalid directions.
- [ ] Suppression sets `blocked_reason = suppressed` for pending, eligible,
      LinkedIn-only and enrolled fixtures without throwing; other Companies remain
      untouched under the existing command contract.
- [ ] `publish` safety phase is admitted; unused personalization columns and
      their Prisma relation are removed with all affected fixture callers repaired.
- [ ] Grants/default-deny policy, constraints, catalogue, revision MAX and
      backup/retention obligations from the database contract are complete. Neither
      WEB_MIN nor WORKER_MIN is advanced at M1.

**Validation:** pgTAP 37 and relevant catalogue/privilege suites, domain parsers,
Prisma generation/TypeScript and foundation lane on a leased disposable database.

**Exit and handoff:** M1 applied cleanly; exact suppression replacement text and
fixtures handed to PUB-03. No new Member-facing publication path is mounted.

**Risk / rollback:** Dropped columns are forward-only schema changes. Disable or
roll back consuming code compatibly; any needed schema reversal is a reviewed
forward migration, never a production reset or migration deletion.

### PUB-03 — Commit publication once and expose protected base reads (M2)

**Outcome:** The complete protected publication/read contract is reviewable and
usable by application adapters, with no public mutation exposure yet.

**Depends on:** PUB-02; PUB-01 contracts; M2 DDL lease; Enrichment acknowledgement
of the canonical initial outbox identity/schema (not yet worker readiness).

**Base branch/PR:** Recorded integration tip containing M1. **Base SHA:** Record
at assignment; future fan-in is owned by the integrator.

**Owned paths and resources:** M2 migration, pgTAP 38 and existing suite 06;
`packages/application/src/campaign-publication.ts`,
`packages/database/src/campaign-publication-repository.ts`; outbox registry and
generic-dispatcher expectation; Published-edge guard in domain/SQL;
`scripts/seed/fixture.ts`, `scripts/seed/seed.ts`,
`apps/web/e2e/outreach-fixture.ts`; database snapshot coordinator and port binding.

**Acceptance criteria:**

- [ ] Active-pair authorization, shape 1–500 distinct UUIDs, scoped identity,
      exact-current Brain and non-null current-review equality fail closed. Warm-up
      is not read as a Publish gate; draft/launched/reviewed-paused campaigns work.
- [ ] A three-member success atomically writes one batch, three pending members,
      three membership-sourced transitions, all requested safety checks, one IDs-only
      outbox event and redacted audit. Failure of any required transition rolls back.
- [ ] Same-key same-selection concurrent requests return identical saved batch
      and exclusions; changed selection conflicts; different-key overlap gives
      named exclusions. Replay precedes gates that changed after the original commit.
- [ ] All-excluded records checks/audit but no batch/member/outbox; repeating
      that unsuccessful attempt creates a new truthful attempt. A foreign-Role ID
      instead refuses the entire request without per-person mutation.
- [ ] Sequence save, review withdrawal, Brain edit, Role archive and suppression
      races have a valid serialized order. Unavailable safety checking writes no
      publication. Trace implicit/trigger locks, not only explicit SQL statements.
- [ ] Shared forward/reverse normalizers resolve every matching Person at the
      selected Company, including full-URL/slug and shared-identifier cases. Crossed
      identifier sets retry safely rather than acquire earlier-rank locks late.
- [ ] Published requires the matching membership source in domain and SQL;
      other pipeline edges remain unchanged. Seed/06/e2e callers change with the
      guard. Synthetic upstream fixtures are test support, not product commands.
- [ ] Ready/member/batch reads and per-Member dismissal are protected, archived
      history remains readable, exclusions use canonical schemaVersion 1, and
      empty/out-of-range pages still carry whole-Role summary counts.
- [ ] One same-handle read-only repeatable-read coordinator calls protected
      readers sequentially with per-read savepoints; optional failure does not
      poison remaining reads. Concurrent completion between statements cannot mix
      snapshots. No audit table becomes a UI read source.
- [ ] All new objects/projections/grants/retention/catalogues are complete; MAX
      advances, WEB_MIN does not. Existing fixture backfill creates no publish intent.

**Validation:** pgTAP 38 plus existing 06/catalogue suites; separate-session
worker-foundation concurrency/fault cases; SQL/TS normalizer vectors; repository
result-parser and same-snapshot/savepoint tests; TypeScript and foundation gates.
Single-session pgTAP is not evidence for concurrent serialization.

**Exit and handoff:** Protected command/read/adapters and canonical event are
available. Give Enrichment the saved outbox/batch identity contract and Sending
the M1→M2 suppression body/guard invariants. PUB-05 completes the visible Members
read milestone; PUB-10 alone exposes the public publication action.

**Risk / rollback:** First product-facing protected caller of Published and
shared suppression rewrite. Retain immutable batches/events; keep the public
entry unmounted. Repair unsafe SQL through a forward migration before exposure.

### PUB-04 — Make Launch count verified-email members (M3)

**Outcome:** The existing Launch card and command use the same eligible-member
operand and coherent count projection without changing other launch gates.

**Depends on:** PUB-03; exclusive M3/shared Launch-shape lease.

**Base branch/PR:** Recorded tip containing M2. **Base SHA:** Record at assignment.

**Owned paths and resources:** M3 migration/pgTAP 39;
`outreach-sending-repository.ts`, `outreach-setup.ts`,
`sending-view-model.ts`, `components/launch-card.tsx` and exact localized gate keys.

**Acceptance criteria:**

- [ ] Pending-only, LinkedIn-only, blocked-only, enrolled-only and completed-only
      members do not satisfy `published_members`; one eligible member does.
- [ ] `member_counts_json` is parsed strictly through database/domain/web;
      the protected command and screen agree. Preserve the shipped label/refusal;
      use the approved verified-email and none-eligible badge variants.
- [ ] Existing unrelated launch gates, sequence preview/history/review and
      setup behavior remain intact. This phase adds no create/activate/send effect.
- [ ] MAX and WEB_MIN advance at M3; database precedes the web build. Mixed
      old-schema/new-web execution fails compatibility rather than reading guesses.

**Validation:** pgTAP 39, parser/view-model tests, `launch-gate-members.spec.ts`,
Playwright/axe and computer-use inspection of none/pending/eligible/mixed states.
Complete code/foundation/browser gates from the QA runbook.

**Exit and handoff:** Exact M3 Launch text and regression evidence delivered to
Sending M9; the suite must remain green after its replacement.

**Risk / rollback:** Web-facing schema shape. Restore a compatible previous web
build before any needed forward schema repair; do not erase memberships or
lower the compatibility floor to hide a mismatch.

### PUB-05 — Replace fixture Members with persisted reads

**Outcome:** The Members region renders stored base data and honest unavailable
sibling states, including empty, archived and failed-read cases.

**Depends on:** PUB-03; exclusive Members card/route/fixture-removal lease.

**Base branch/PR:** Recorded tip containing M2; may prepare alongside PUB-04 on
disjoint paths. **Base SHA:** Record at assignment.

**Owned paths and resources:** `members-data.ts`, `members-view-model.ts`,
`members-card.tsx`, summary/table/status/batch/disclosure/refresher/unavailable
components; Outreach page and `outreach-screen.tsx`; Members localization;
`outreach-members.spec.ts` and corresponding unit tests.

**Acceptance criteria:**

- [ ] Remove fixture Publish/Members data and inbox-derived `placeholderStateFor`
      decisions from this region. Do not replace a failed stored read with samples.
- [ ] Render summary/50-row pagination, stable ordering, persistent per-Member
      batch dismissal and saved named exclusions; count totals also work on an
      empty requested page. Archived records remain readable and mutations absent.
- [ ] Bind M2's existing coordinator; no new reader/revision bypass. Optional
      Enrichment/Sending absence is explicit, without inferred failure thresholds,
      completed/replied outcomes or a guessed Retry action.
- [ ] Pending data refreshes every 20 seconds only when no dialog/sheet is open;
      focus, disclosures and pagination survive refresh; reduced-motion behavior
      and localized live-region announcements are preserved.
- [ ] The read-only page mounts no Publish mutation, fake export or Sending
      control. Unrelated sending/sequence cards fail independently.

**Validation:** View-model bucket/refusal tests; Playwright for PS0–PS10 base
states, unavailable/malformed facets, pagination and refresh focus; axe plus
computer-use inspection at the runbook's relevant desktop/narrow viewports.

**Exit and handoff:** Stored Members read milestone complete; component
boundaries handed independently to dialog, export and sibling-facet owners.

**Risk / rollback:** Fixture facts could masquerade as persistence. Fall back to
an explicit unavailable card or compatible read-only version, never old fixtures.

### PUB-06 — Prepare a complete Ready selection dialog

**Outcome:** The Publish dialog's selection/loading/refusal interaction is
implemented and testable against the real protected Ready read, ready for the
public-action integration phase.

**Depends on:** PUB-05; PUB-01 schemas; M2 Ready read.

**Base branch/PR:** Recorded tip containing PUB-05. **Base SHA:** Record at assignment.

**Owned paths and resources:** `publish-dialog.tsx`, read-shaped
`loadReadyPoolAction`, dialog/action-state contract tests and localization;
`publish-candidates.spec.ts` synthetic harness. Shared Members mounting stays with
PUB-10; export sheet files may progress independently.

**Acceptance criteria:**

- [ ] Loading skeleton and unavailable read refuse selection; suppressed rows
      stay disabled with who/when/reason; cross-Role notes remain non-blocking.
- [ ] Select all affects only enabled rendered rows, exposes indeterminate
      state and announces exact selected count. The request contains explicit IDs,
      never a trusted “all” flag or count.
- [ ] Current-review/Brain/no-campaign states prevent opening as specified;
      full confirmation/refusal/result states preserve selection and request identity
      when appropriate. Null review operands never enable confirmation.
- [ ] Confirming locks checkboxes/close/submit with aria-busy; focus traps and
      returns correctly; Ready rows do not refresh under an open dialog.
- [ ] Paid-enrichment/no-send and launched-queue copy comes from the approved
      catalogue. It does not promise immediate sending at Launch or call a provider.
- [ ] No public mutation action or temporary bypass is mounted before PUB-10.
      Prepared components are exercised through synthetic tests, not fake product
      candidate writes or an unreviewed feature flag.

**Validation:** Strict action input/result tests, Playwright loading/selection/
keyboard/late-refusal/confirming cases and axe. Computer-use review checks the
same UI states in the synthetic harness; record this as harness evidence until
PUB-10 exercises the real route/action seam.

**Exit and handoff:** Reviewed dialog/state contract ready for one integration
owner to bind the actual command and consumer-ready route.

**Risk / rollback:** A partial dialog could imply an operational mutation.
Keep it unmounted until public-action acceptance passes; revert additive UI
preparation without changing committed database intent.

### PUB-07 — Preserve immutable export bytes and replay (M6)

**Outcome:** A protected application/export/Storage/download slice creates and
serves immutable exports safely through concurrency and lost responses.

**Depends on:** PUB-03 and PUB-01 CSV contracts. Functional DDL dependency is M2
only; the shared migration lane must have merged M3/M4/M5 before assigning M6.

**Base branch/PR:** Recorded integrated tip through M5. **Base SHA:** Record at
assignment; do not branch an M6 migration from a stale PUB-03 tip.

**Owned paths and resources:** M6 migration/pgTAP 42; export application/domain/
repository boundary; `apps/web/src/server/heyreach-export-storage.ts`; export
Server Action and private attachment Route Handler at
`apps/web/src/app/(workspace)/roles/[roleId]/outreach/exports/[exportId]/route.ts`;
Storage bucket, required projections/catalogues and backup classification entry.

**Acceptance criteria:**

- [ ] Campaign/batch automatic scopes include only eligible unexported
      LinkedIn-only members; explicit one-member scope also permits the reviewed
      bounced-member choice. Missing LinkedIn URLs are named skips, not silent rows.
- [ ] Replay validates canonical role/scope/format hash before current
      eligibility. Changed scope under the same key conflicts; committed replay
      survives later suppression, exports, profile edits and Role archive.
- [ ] Only `not_created` proceeds to a candidate snapshot and upload; an
      all-skipped snapshot returns without upload. Each required upload uses a
      fresh artifact UUID/path, one rendered snapshot and `upsert: false`.
      Metadata commit serializes same-key and overlapping
      different-key exports; changed ID set/URL yields stale selection.
- [ ] Path/Role/Company/artifact/hash/size/scope validation is authoritative.
      Commit creates file artifact, export rows and redacted audit together without
      a network call in that transaction.
- [ ] The private CSV bucket is 5 MB/text-csv bounded with INSERT/SELECT only.
      Authenticated overwrite, DELETE and unreferenced SELECT are refused; a wrong
      Role/Company path or artifact association is refused.
- [ ] Force a committed metadata transaction with a lost response: replay still
      serves original bytes/hash. A losing replay/refusal never deletes any upload;
      unresolved outcome retains the request key and safe Retry. Orphan objects
      stay unreadable residue; no sweeper is introduced.
- [ ] The active-Member scoped download streams the stored artifact with
      attachment, text/csv and private/no-store headers; wrong Role/export is 404;
      no signed URL is minted and re-download writes nothing.
- [ ] MAX/WEB_MIN, grant signatures, Prisma, policy catalogue and backup bucket
      classification advance together at M6. No new migration position or table
      beyond the approved contract is added.

**Validation:** pgTAP 42; domain CSV property tests; repository/action/route tests;
separate-session same-key/overlapping-scope races; real authenticated local
Storage UPDATE/DELETE/SELECT refusal; Playwright download and original-byte
comparison after lost commit response. Run database/browser/backup-classification
checks applicable under the shared runbook; catalogue inspection alone does not
prove Storage enforcement.

**Exit and handoff:** Immutable export API/download boundary and sanitized
fault evidence ready for PUB-08. Export scopes and one-member action are usable
without the future Candidates drawer.

**Risk / rollback:** Never delete an upload in response to a database exception.
Withdraw new export action exposure while retaining committed history/downloads;
repair forward. Accepted unreadable residue is not a license for cleanup.

### PUB-08 — Make exports explicit and history downloadable

**Outcome:** The Outreach sheet supports one deliberate campaign/batch/member
export and saved original downloads, with bounce and unknown-result behavior.

**Depends on:** PUB-05, PUB-07; no Enrichment policy or Sending control ownership.

**Base branch/PR:** Recorded tip containing both prerequisites. **Base SHA:**
Record at assignment; root owns fan-in.

**Owned paths and resources:** `heyreach-export-sheet.tsx`,
`exports-disclosure.tsx`, export action-state rendering, Members export entry
points and `heyreach-export.spec.ts`; Members localization only.

**Acceptance criteria:**

- [ ] PS33–PS38a show stated scope, CSV format, named skips, stored history and
      original download; empty/stale/definite/unknown outcomes remain distinct.
- [ ] PS32/PS33a provides explicit Add to export for one bounced member, never
      auto-selecting that person into campaign/batch export. Blocked reasons and
      LinkedIn-only remain distinct in words, action and counts.
- [ ] Exporting changes neither contacted/pipeline state nor provider account;
      re-download creates nothing. A missing URL remains awaiting export.
- [ ] The sheet and lost-outcome retry preserve key/focus/selection semantics;
      background refresh pauses while open, and history remains after reload/archive.
- [ ] Hand the single-member command/guard/action contract to Owner A or the
      assigned Candidates UI owner for PS40. Do not edit that drawer here or block
      the Outreach single-member decision on its delivery.

**Validation:** Playwright full attachment download, saved history, bounce
single scope, stale/unknown retry and keyboard cases; axe and computer-use
inspection of PS33/33a/36/37/38/38a. Reuse PUB-07 Storage fault evidence rather
than manufacture a fake browser success.

**Exit and handoff:** Explicit Outreach export is complete; record the external
PS40 recipient and contract acknowledgement in execution-state.

**Risk / rollback:** Hide new export entry points while retaining authorized
saved downloads. Never mark failed/unknown export as complete or delete residue.

### PUB-09 — Render Enrichment truth and exact-generation Retry

**Outcome:** Members/batch summaries display current Enrichment work, failures,
thresholds and actionable Retry without inventing policy or attempts.

**Depends on:** PUB-05; M4 work contract, registered/tested Enrichment consumer
and recovery; M7 same-handle facets and `retryEnrichmentBatchAction` ready.

**Base branch/PR:** Recorded integration tip containing M7 and those worker/
action implementations. **Base SHA:** Record at assignment; M7 existing alone
is not sufficient evidence of the consumer predicate.

**Owned paths and resources:** Publish facet binding/parser, Members summary/
status projection and `batch-summary.tsx`; Enrichment owns its action, policy,
worker and `Product.Outreach.enrichment.*` copy. Coordinate fixture/copy leases.

**Acceptance criteria:**

- [ ] Use the coordinator's supplied query handle. Missing/malformed facet or
      inconsistent base status becomes unavailable, while other snapshot reads work.
- [ ] Pending before/after the stored 15-minute threshold remains Finding
      email; only the latter adds ordinary slowness copy. Neither enables Retry.
- [ ] Durable dispatch failure/lifecycle hold and paid-call errors render the
      exact owning failure state without fabricating a paid attempt or true miss.
- [ ] Allowed/after/unavailable Retry includes exact expected generation,
      reason/time and fresh request identity. Same-key concurrent Retry replays;
      stale generations do not clear a newer halt; unaffected active work is respected.
- [ ] Counts resolve to one bucket per member and one coherent batch line
      across completion/refresh. Retry imports the sibling action rather than
      creating a second mutation path.

**Validation:** Runtime facet/schema tests, coordinated snapshot regression,
synthetic worker-to-database-to-browser recovery, Playwright PS16a/18/19/20 and
reason variants; computer-use inspection of allowed/deferred/unavailable Retry.
Verify the registered composition with injected fakes; no live Crust call.

**Exit and handoff:** Root records the Enrichment-ready predicate and evidence;
PUB-10 may now integrate public Publish if its other prerequisites pass.

**Risk / rollback:** Disable Retry/render unavailable when the contract is
missing; preserve pending work and do not reset its generation or budget.

### PUB-10 — Expose coherent Publish and recover uncertain results

**Outcome:** The actual Outreach route runs the complete explicit selection →
protected commit → durable enrichment → saved Members result flow.

**Depends on:** PUB-04, PUB-06, PUB-09; consumer/recovery readiness recorded;
M2 public command and registry intact on the integrated base.

**Base branch/PR:** Recorded fan-in tip containing all prerequisites.
**Base SHA:** Record at assignment; root owns public-route integration.

**Owned paths and resources:** `members-actions.ts`, `members-action-state.ts`,
Members header/dialog mounting, action revalidation and `publish-candidates.spec.ts`;
shared route/card writes only under the Publish integration lease.

**Acceptance criteria:**

- [ ] Mount the real Publish entry only after the registered consumer and
      recovery seam pass; no temporary public endpoint, feature-flag bypass or fake
      candidate-producing command is used to make the screen demonstrable.
- [ ] Preserve original request identity and selection when response is lost;
      a retry returns original committed batch/exclusions. Whole-batch refusal stays
      in the dialog and announces its named reason. All-excluded is accurately shown.
- [ ] Late suppression, another Member's overlapping publication, changed copy/
      Brain review and archived Role behave by the protected command's outcomes,
      with keyboard/focus/busy states matching the screen contract.
- [ ] Publish before mailbox readiness works. Publish into launched or reviewed
      paused campaigns queues/enriches without re-launching or pushing leads.
- [ ] Refresh exposes synthetic Enrichment progress/halt/retry results and the
      eligible-member Launch operand. No provider is contacted by the action.
- [ ] Public route reloads/history/dismissal preserve stored data, with active
      Member revocation enforced on the next guarded action/read.

**Validation:** Real route/action/database/registered-fake-worker Playwright
journey, including dropped post-commit response and concurrency; pgTAP/foundation
regressions for relevant changes; computer-use desktop/narrow and keyboard
inspection of the actual route. Record no-provider evidence from injected
composition, not merely a missing API key.

**Exit and handoff:** Public-flow code is coherent for a separately authorized
release. Report the new current/live boundary to root for README/AGENTS/PRD
updates at actual implementation/release; do not claim real candidate readiness
without its upstream and environment gates.

**Risk / rollback:** Remove/disable the public entry through a compatible
reviewed code rollback while keeping intent and pending work recoverable. Do not
revert memberships, rewrite pipeline history or orphan the consumer mid-drain.

### PUB-11 — Integrate Sending's full Members projection

**Outcome:** Publish renders Sending-owned queued/enrolled/terminal controls and
reply availability from the one full M13 facet, without implementing sending.

**Depends on:** PUB-05; M13 full same-handle reader and reviewed control/component
contracts. M9/M11 replacements must preserve Publish M3/M1/M2 assertions.

**Base branch/PR:** Recorded tip through M13 and accepted Sending contracts.
**Base SHA:** `58c96eb083b6b7750080184ccb0f2f0aadeefd12` (accepted SND-16
handoff; PUB-11 implementation commit `c349e6a5a705ae4eb52c5d91fdd995e3d1cdb4c2`).

**Owned paths and resources:** Publish's Sending facet binding, Members status/
summary/table composition and sibling component slots. Sending owns `sending-*`
controls, mutations, health, read models and its translation namespace.

**Acceptance criteria:**

- [x] No earlier/light Sending reader is introduced. The full facet uses the
      supplied transaction handle and explicit whole-Role unmatched summary even
      on empty pages; successor/current-history selection follows Sending's rule.
- [x] Render queued/Starting/stopping/paused/completed/replied/blocked and
      attribution/identity unavailable states without double-counting or fabricating
      a sent time, version, reply destination or next action.
- [x] Per-member Resume cannot bypass Role pause; Reassign stays disabled until
      the next-unsent-step capability is proven; only eligible unavailable-mailbox
      rows expose the future reassignment decision. Controls remain sibling-owned.
- [x] Missing Triage consumer/UI shows recorded/pending and Triage unavailable,
      not the fixture thread link. Outreach owns count/link only when its real
      destination is ready, never a new Triage tab or classifier.
- [x] S2's current-day cap/window gate, first/follow-up accounting, complaint
      source and exact-history proof remain Sending release gates, not certifications
      issued by this rendering phase.

**Validation:** Facet schema/base-status/snapshot tests; Playwright PS22–PS25,
PS28–PS32 and empty-page unmatched counts with controlled stored/fake-provider
observations; computer-use action availability/pending UI review. Keep M1/M2/M3
pgTAP regressions green after M9/M11. No real send/webhook/provider call.

**Exit and handoff:** Publish renders the complete available Sending contract;
remaining provider/Triage limitations are recorded explicitly in shared state.

**Risk / rollback:** Restore explicit unavailable facet presentation if the
contract fails. Never restore fixtures or issue Sending mutations from Publish.

### PUB-12 — Prove the integrated Publish outcome and recovery boundary

**Outcome:** A reviewer can trace every Publish requirement and UI state to code,
passing evidence and any separately owned release prerequisite.

**Depends on:** PUB-04, PUB-08, PUB-10, PUB-11; shared QA/resource lease; root
records required external readiness separately from local synthetic acceptance.

**Base branch/PR:** `integrate/snd16-after-snd15` exact accepted candidate tip.
**Base SHA:** `931947c018f27f0d46ed9e5c4a2d18d731db603b`; repeated in the
[sanitized local evidence index](./pub12-evidence.md).

**Owned paths and resources:** Publish end-to-end/fault fixtures/spec refinements,
this plan's coverage/evidence; root owns shared execution/QA/state and permanent
README/AGENTS/PRD boundary integration. Verification-only PR is valid if no
additional implementation change is necessary.

**Acceptance criteria:**

- [x] All coverage rows below have exact test/run evidence; skips or sample
      screenshots do not count as implemented behavior. Capture actor/scope,
      snapshot, race, replay and Storage safety paths, not just a happy path.
- [x] Re-run predecessor Publish suites after the complete M1→M13 integration;
      validate mixed-version floors and no public action when a required consumer
      is unavailable. Final application/database CI results are recorded when run.
- [x] Demonstrate reload/recovery after lost publication response, lost fan-out,
      stale-generation Retry and committed-but-unanswered export; every outcome
      retains original identity and no test calls a paid provider.
- [ ] Computer-use evidence covers the real route and relevant viewports,
      keyboard/focus/reduced-motion states alongside Playwright/axe. If the surface
      is unavailable to automation, record the exact limitation and remaining
      operator inspection; do not claim or bypass that proof.
- [x] Confirm immutable export history survives the applicable recovery drill;
      any backup tooling changes trigger the runbook's backup smoke ordering. Do
      not run a destructive reset while another phase leases the database.
- [ ] Root accepts operational ownership, explicit exposure/rollback controls,
      upstream candidate and provider gates, drawer handoff and current-boundary
      updates. Local acceptance is not authorization for hosted deployment or data.

**Validation:** Full applicable code, database/foundation and browser gates;
focused concurrent faults and authenticated Storage requests; sanitized evidence
index with base SHA, date, fixture, expected/observed result and CI/run links.
The shared QA runbook owns exact commands and run order.

**Exit and handoff:** Root can mark the Publish milestone accepted with local
implementation evidence and separately classified release gates. `Done` requires
its defined outcome and accepted external handoffs; never use it to mean merely
“plan written” or “provider key absent”.

**Risk / rollback:** Stop exposure on an authorization, suppression, replay,
immutable-byte or inconsistent-summary failure. Preserve committed intent,
exports and evidence; repair forward and repeat only affected plus required
integration checks. No generic destructive rollback is safe.

## Requirement and screen coverage

| Requirement / behavior                           | Accountable phases                                                       | Screen states / evidence                                                                                                                |
| ------------------------------------------------ | ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| V1-OUT-16; 40–41; A1–A4/A7; B1–B10               | PUB-03/05/06/10                                                          | PS0–PS3, PS11/11a/11b–PS15; real Ready pool, disabled gates, selection, authorization and keyboard.                                     |
| V1-OUT-42–46; 50–52; C1–C9/H1–H4                 | PUB-03/05/10/12                                                          | PS8, PS16/17, all six named refusals and unknown publish outcome; pgTAP plus separate-session race/replay and durable history.          |
| V1-OUT-18; 47–48; D1–D14/F                       | PUB-05/09/10/11                                                          | PS4–PS10, PS16a, PS18–PS31; disjoint buckets, empty-page counts, facet absence and same snapshot; publish into live/paused queues only. |
| V1-OUT-19; E1–E10; export history                | PUB-01/07/08/12                                                          | PS26/27, PS33/33a–PS38/38a; CSV property, authenticated Storage refusal, concurrency, lost response and original-byte download.         |
| V1-OUT-49; A5/G                                  | PUB-04/12                                                                | PS39; unchanged Launch label/refusal and verified-email operands across all noneligible statuses; preserve after M9.                    |
| V1-OUT-53–54; D7–D12; P12/E14                    | PUB-01/02/03/08/09/11                                                    | PS28–PS32/33a; reason/selection coherence, Company scope, distinct bounced row and explicit export only.                                |
| Screen §A/B and §Keyboard/focus/landmarks/motion | PUB-05/06/08/09/10/11                                                    | Refresher pause, focus retention, disclosures/pagination, aria-live/aria-busy, axe and computer-use checks.                             |
| PS40 / V1-SCR-9 drawer                           | PUB-08 provides contract; Owner A / assigned Candidates owner implements | Non-blocking named handoff; Outreach one-member export is included here. Do not claim the drawer shipped.                               |
| V1-INT-17 / V1-SCR-5 checklist wording           | Root/Role overview owner                                                 | Request/track the approved “no header checklist gate” wording; Publish implements no extra gate.                                        |
| Triage / Sending release and proof               | PUB-11 consumes; sibling owners implement                                | Truthful unavailable/pending and disabled controls until capability/dependency evidence; no proof inferred from a UI fixture.           |

The grouped milestone for architecture's M2 “whole Members card” is
PUB-03 + PUB-05 + PUB-06, with mutation exposure deliberately withheld for PUB-10.
The M6 export milestone is PUB-07 + PUB-08. This separates independently
verifiable preparation/integration outcomes without creating an unsafe public
half-flow or reassigning database ownership.

## Rollout and recovery

| Stage                      | Entry predicate                                                              | Safe action / evidence                                                            | Abort or recovery                                                      |
| -------------------------- | ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Contract preparation       | Approved baseline and path lease                                             | Pure tests/fakes; no route or provider exposure                                   | Reconcile contract before consumers diverge.                           |
| Stored foundation          | Assigned M1/M2 slot and complete database obligations                        | Apply on leased local disposable database; protected command/concurrency evidence | Keep public entry unmounted; repair SQL forward.                       |
| Read and gate changes      | M2 read contract; M3 database before web                                     | Persisted Members/unavailable UI; compatibility failure is explicit               | Compatible read-only/unavailable UI, never fixtures.                   |
| Export integration         | M6 after M5 merge; immutable Storage enforcement proven                      | Local authenticated download/replay/byte-preservation evidence                    | Withdraw new creation while retaining committed downloads; no cleanup. |
| Publish exposure candidate | PUB-10 prerequisites and registered recovery verified                        | Code is coherent for release; synthetic full journey and failure evidence         | Do not expose a consumerless action; preserve queued work on rollback. |
| Sibling integration        | M7/M13 predicates, predecessor regression suites green                       | Render available facts and exact controls; unavailable dependencies explicit      | Fail optional facets independently.                                    |
| Hosted/real use            | Root's separately authorized environment/release gates and upstream producer | Follow canonical shared plan/runbook; actual evidence recorded there              | No plan/table/CI pass substitutes for hosted/provider authorization.   |

## Validation evidence and resume record

At initial drafting, implementation evidence is **Not run**. Planning checks
are tracked separately; no future pgTAP, TypeScript, Playwright, computer-use,
Storage or CI result is represented as passing. The current provider-free
harness uses `packages/config/src/provider-free-test.ts`, root test wrappers and
isolated Playwright ports 3100/3101. Follow its environment/port checks; do not
point it at an already-running provider-capable development server. Enrichment's
new provider environment names must be classified by that owner before PUB-09's
fake-worker demonstration. A bare database reset does not provision runtime
logins; use the QA runbook's full setup/health path. On a runtime without proven
local Docker support, record the blocker and obtain attributable CI evidence;
never substitute a hosted database or bypass topology/guard checks.

| Scope                                       | Evidence status                                                                                                                                                                                                          | Owner / location                                                   |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| Current-state verification                  | Current main `1998700e` and local candidate parent `b03dcd0d` inspected on 2026-09-10; provider-free database, workflow, backup and persisted route/browser evidence is indexed separately                               | Publish owner; [PUB-12 evidence](./pub12-evidence.md)              |
| Plan formatting, whitespace and local links | Passed on 2026-09-06: installed Prettier, whitespace check, 13 local links and twelve consecutive ticket headings/required fields                                                                                        | Publish owner; no implementation acceptance implied                |
| PUB phase acceptance                        | The integrated candidate includes PUB-01–12 and accepted corrections. Provider-free recovery plus persisted route/action/browser acceptance are complete locally; final exact-head automation is rerun after composition | [PUB-12 evidence](./pub12-evidence.md) and shared execution ledger |
| External provider/upstream/drawer gates     | CE-GATE/provider release, upstream production candidates, Owner-A archive behavior, durable Triage and root hosted rollout remain explicitly unexercised                                                                 | Named owners in execution-state                                    |

Before compaction, handoff, interruption or phase exit, update the canonical
execution-state record with:

- phase/ticket/PR, actual branch/base/full head SHA and dependency merge SHAs;
- exact owned paths and outstanding shared-resource leases;
- accepted decisions versus proof gates, current feature exposure and immutable
  request/generation examples using synthetic IDs only;
- checked criteria, command/run evidence and sanitized expected/observed failure;
- remaining work, current blocker and the next bounded action;
- active local processes/session/ports, disposable database fixture state and
  cleanup obligations; never credentials or personal/provider payloads.

On resume, read execution-plan, QA runbook, execution-state and this phase;
inspect status/base before tools mutate anything; verify leases and prerequisite
predicates; preserve unrelated work. Do not restart completed provider intent,
reset idempotency keys, republish a saved batch or recreate exports because a
conversation was compacted.

## Open coordination items

| Item                                                             | Owner                       | Needed by                                | Disposition                                                                                     |
| ---------------------------------------------------------------- | --------------------------- | ---------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Integrated base and refreshed pgTAP numbering                    | Root                        | Each assignment                          | Recorded above; re-verify after subsequent merges. Logical M1/M2/M3/M6 unchanged.               |
| Actual phase assignees, bases and Linear IDs                     | Root                        | Each assignment                          | Linear IDs are indexed below; actual assignees and bases are recorded per assignment.           |
| Enrichment ready consumer/recovery and M7 port/action            | Enrichment owner            | PUB-09/PUB-10                            | Concrete predicates above; table existence is insufficient.                                     |
| Full M13 Sending facet and capability states                     | Sending owner               | PUB-11                                   | Integrated with accepted PUB-11 corrections in base `931947c018f27f0d46ed9e5c4a2d18d731db603b`. |
| Candidates drawer and Role checklist wording                     | Owner A / assigned UI owner | Handoff acceptance / operational rollout | External implementation; does not block Outreach one-member export.                             |
| Real Crust/HeyReach import/provider evidence and hosted exposure | Root / operator             | Relevant authorized pilot or release     | Not part of this planning task; use synthetic local tests meanwhile.                            |

## Progress and completion

| Date       | Change                                                                                                                                                                                                                                                                                           | Next action                                                                                                                     |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| 2026-09-06 | Drafted and document-checked twelve Publish delivery phases; preserved serial M1/M2/M3/M6 ownership and consumer-gated public exposure after main integration                                                                                                                                    | Drafting-stage next action: reconcile Linear IDs and integrated review; implementation unstarted.                               |
| 2026-09-10 | Implemented PUB-11 on `feat/pub11-sending-member-binding` from accepted SND16 `58c96eb`: strict same-snapshot facet binding, truthful states/action matrix, and provider-free production-route acceptance at 320px/200%                                                                          | Independent review and integration; PUB-12 still owns the combined release proof.                                               |
| 2026-09-10 | Implemented PUB-12's remaining provider-free recovery proof from exact integrated base `931947c0`: actual stale-generation Retry lineage, genuine committed-but-unanswered export recovery, immutable bytes/history, predecessor pgTAP/runtime/backup and focused browser accessibility evidence | Independent review accepted the composed local candidate; external rollout gates remain separately owned.                       |
| 2026-09-10 | Composed PUB-12 with SND-17–19, SND-18 health, the persisted production-route browser case and current main in local candidate parent `b03dcd0d`; retained migrations through `074000` and default-off release behavior                                                                          | Run the serialized exact-head provider-free gate matrix; do not infer CE-GATE, Triage, Owner-A archive or hosted authorization. |

Integrated review is complete and the finalized Linear issues are indexed below.
Record executable bases, owners and resource leases before assigning each phase.
Mark Done only when the outcome and coverage are
evidenced, shared resources released, permanent current-boundary docs updated,
operational ownership accepted and external handoffs recorded. If superseded,
link the successor; do not retain this as a competing architecture authority.

## Linear ticket index

Finalized issue links come from the [shared Linear map](../outreach/linear-map.json).
The current local integrated candidate contains PUB-01–12, including M9.C4,
exact export lineage and PUB-11's accepted corrections. Its provider-free
implementation and independent review are complete; the final exact-head gate
matrix is recorded separately from CE-GATE/provider release, upstream candidate
production, Owner-A archive behavior, durable Triage and hosted rollout. The
ticket index does not prove merge, deployment or provider activation.

| Stable key | Linear issue                                                                                                             | Phase title                                                  |
| ---------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------ |
| PUB-01     | [PRO-98](https://linear.app/provena-os/issue/PRO-98/pub-01-pin-publication-read-and-csv-contracts)                       | Pin publication, read and CSV contracts                      |
| PUB-02     | [PRO-99](https://linear.app/provena-os/issue/PRO-99/pub-02-make-blocked-memberships-coherent-m1)                         | Make blocked memberships coherent (M1)                       |
| PUB-03     | [PRO-100](https://linear.app/provena-os/issue/PRO-100/pub-03-commit-publication-once-and-expose-protected-base-reads-m2) | Commit publication once and expose protected base reads (M2) |
| PUB-04     | [PRO-101](https://linear.app/provena-os/issue/PRO-101/pub-04-make-launch-count-verified-email-members-m3)                | Make Launch count verified-email members (M3)                |
| PUB-05     | [PRO-102](https://linear.app/provena-os/issue/PRO-102/pub-05-replace-fixture-members-with-persisted-reads)               | Replace fixture Members with persisted reads                 |
| PUB-06     | [PRO-103](https://linear.app/provena-os/issue/PRO-103/pub-06-prepare-a-complete-ready-selection-dialog)                  | Prepare a complete Ready selection dialog                    |
| PUB-07     | [PRO-104](https://linear.app/provena-os/issue/PRO-104/pub-07-preserve-immutable-export-bytes-and-replay-m6)              | Preserve immutable export bytes and replay (M6)              |
| PUB-08     | [PRO-105](https://linear.app/provena-os/issue/PRO-105/pub-08-make-exports-explicit-and-history-downloadable)             | Make exports explicit and history downloadable               |
| PUB-09     | [PRO-106](https://linear.app/provena-os/issue/PRO-106/pub-09-render-enrichment-truth-and-exact-generation-retry)         | Render Enrichment truth and exact-generation Retry           |
| PUB-10     | [PRO-107](https://linear.app/provena-os/issue/PRO-107/pub-10-expose-coherent-publish-and-recover-uncertain-results)      | Expose coherent Publish and recover uncertain results        |
| PUB-11     | [PRO-108](https://linear.app/provena-os/issue/PRO-108/pub-11-integrate-sendings-full-members-projection)                 | Integrate Sending's full Members projection                  |
| PUB-12     | [PRO-109](https://linear.app/provena-os/issue/PRO-109/pub-12-prove-the-integrated-publish-outcome-and-recovery-boundary) | Prove the integrated Publish outcome and recovery boundary   |

## Members ordering implementation clarification — 2026-09-07

[The shared ordering contract](../outreach/member-ordering.md) assigns the
existing protected base-reader extensions to PUB-07/M6 and CE-07/M7; SND-16/M13
preserves the composed result. Each database owner sorts before pagination and
retains M2 authorization/snapshot/summary regressions. PUB-09/PUB-11 consume that
order without client re-sorting or unbounded all-Member hydration. This preserves
signed D16 and the thirteen-migration merge order.

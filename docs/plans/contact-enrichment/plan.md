# Contact Enrichment delivery plan

| Field                          | Value                                                                                                                                                          |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status                         | `Active` — implementation is tracked in the shared ledger; M9.C1 is allocated but not merged or live                                                           |
| Owner                          | Tharsihan (Engineer B); the integration owner assigns individual ticket assignees                                                                              |
| Tracking                       | [Outreach — Contact Enrichment](https://linear.app/provena-os/project/outreach-contact-enrichment-8956c804177b); [ticket map](../outreach/linear-map.json)     |
| Target branch                  | `main`, after the accepted planning change is merged                                                                                                           |
| Approved architecture baseline | Contact Enrichment revision 4, with Publish revision 4 and Sending revision 4.1; architecture approval does not authorize a provider call or hosted activation |
| Verified repository base       | Alignment 3.3 reviewed against `origin/main` `6e52836cfcc022682defa77499e7ca8f5c11b57b`                                                                        |
| Last verified                  | 2026-09-08; correction ownership, serial frontier and compatibility floors reconciled                                                                          |
| Review cadence                 | At integrated review, every branch cut or rebase, and any contract, migration-frontier or external-gate change                                                 |
| Execution status               | All CE tickets planned; no implementation or validation run is claimed by this document                                                                        |

## Outcome and acceptance boundary

A confirmed Publish creates durable enrichment work. Each still-pending person
either reuses a fresh verified personal address, obtains a strictly validated
Crust result, becomes LinkedIn-only after a true miss, or remains pending with a
controlled failure or hold. A lost event, expired worker, later suppression or
repeated Retry must not create an unbounded paid lookup or restore an unsafe
selection. The CPL reads truthful progress in Publish's Members card and Crust
health and figures in Settings; the only enrichment action is Retry batch.

The [requirements](./requirements.md), [screens](./screens.md) and
[architecture](./architecture.md) own policy, interaction and implementation
contracts. [Decisions](../outreach/decisions.md) and the binding
[alignment](../outreach/arch-alignment.md) govern shared behavior and ownership.
This plan schedules those contracts; it does not introduce a new vendor,
verification service, address editor, candidate writer, export flow or Triage
implementation.

The [integrated execution plan](../outreach/execution-plan.md) owns cross-project
ticket mappings, merge order and assignments. The
[QA runbook](../outreach/qa-runbook.md) owns executable command recipes and shared
test-resource leases. [Execution state](../outreach/execution-state.md) owns
current branch SHAs, PRs, evidence, external gates and the resumable work queue.
Keep volatile execution facts there instead of duplicating them here.

**Local delivery and live proof are separate.** The dated
[Crust probe](../outreach/crust-probe-findings.md) observed a disabled contact
endpoint on 2026-09-06 and did not run Phase B. CE-01 through CE-11 can be built
and tested with realistic, runtime-validated synthetic responses and unavailable
ports. CE-12 prepares a bounded operator probe and evidence checklist. Its
unexecuted live checks remain release gates; unavailable entitlement is neither
a waiver of proof nor a reason to stop all implementation. A disabled endpoint
leaves affected published members pending with a named failure, never silently
converts a provider error to LinkedIn-only, and buys no contact lookup.

## Checked starting point and required changes

| Checked evidence                                                                                                                                                      | Consequence for delivery                                                                                                                                                                                                           |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/application/src/outreach-ports.ts`, `packages/testkit/src/provider-fakes.ts`                                                                                | An unused enrichment port and generic fake exist. Replace the port deliberately and add verified contract-shaped fixtures; do not describe the existing fake as observed Crust behavior.                                           |
| `packages/application/src/provider-effects.ts`, `packages/database/src/provider-effect-repository.ts`, `supabase/migrations/20260903022653_provider_effect_store.sql` | The generic executor settles its own effect and lacks the planned shared claim-token extension. CE-03 adds the completion-delegating sibling and atomic business settlement; Sending M9 later evolves the shared store compatibly. |
| `packages/integrations/src/outreach/execution.ts` and `outreach/instantly/`                                                                                           | Existing deadline and telemetry patterns are reusable, but generic failures lose enrichment cost/retry metadata. CE owns a typed value-or-failure envelope and dispatch-aware timeout classification.                              |
| `apps/workflows/src/inngest/reconcile-provider.ts`, `reconcile-provider.test.ts`                                                                                      | Reconciliation currently serves Instantly. Add bounded Crust probe and enrichment recovery steps whose failures cannot replay the existing Instantly step.                                                                         |
| `packages/contracts/src/outbox-events.ts`, `apps/workflows/src/inngest/outbox-dispatcher.ts`                                                                          | Publish alone adds the initial generic-lane event. The child enrichment event is Inngest-only; no new dispatcher lane.                                                                                                             |
| `apps/web/src/features/settings/components/settings-screen.tsx` and its tests                                                                                         | Reuse the shipped ConnectionCard and controlled reason mapping; no new settings route or secret form.                                                                                                                              |
| `scripts/local/verify-workflow-runtime.ts`, `scripts/test/run-provider-free.ts`, `packages/config/src/provider-free-test.ts`                                          | Extend the existing provider-free runtime acceptance lane. No second acceptance runner or test command that inherits real provider credentials.                                                                                    |
| `supabase/tests/36_sequence_link_inserts.test.sql` on refreshed main                                                                                                  | Existing suite 36 is occupied. The logical thirteen-migration plan remains unchanged; Enrichment's assigned new suites are 40, 41 and 43.                                                                                          |

The baseline relational tables do not make enrichment live. All paths described
below as new are proposed implementation paths, not evidence that files already
exist. At branch cut, re-read the root and nearest app instructions and relevant
installed Next.js guides before changing either app. Check current code again
when the recorded base changes.

### Reviewed post-M9 correctness position

Alignment 3.3 reserves M9.C1 / `20260908021000` for the pending Contact
Enrichment correctness migration. It follows M9 because M9 replaced the shared
provider-effect fencing used by Enrichment, and it must preserve M4/M7 behavior
while extending suites 40 and 43. M9.C1 raises MAX, the database runtime floor,
WEB_MIN and WORKER_MIN to its own revision. This is a forward correction to
existing CE ownership, not a new CE phase or M14, and its allocation is not
evidence that the branch has merged, been deployed or contacted Crust.

## Dependency graph and merge protocol

Each row is one ticket and one reviewable PR with a tested outcome. `M4`, `M5`
and `M7` refer to alignment's logical migration positions, never invented
timestamps. The global sequence is still M1–M13. A semantic dependency on M4
does not permit M7 to merge before intervening M5/M6.

| Ticket | Outcome                                                            | Wave                               | Migration / suite                          | Dependencies for completed PR                                                          |
| ------ | ------------------------------------------------------------------ | ---------------------------------- | ------------------------------------------ | -------------------------------------------------------------------------------------- |
| CE-01  | Strict personal-email adapter and realistic fakes                  | 0                                  | —                                          | Accepted planning baseline                                                             |
| CE-02  | Account discovery and configuration fail closed                    | 0                                  | —                                          | Accepted planning baseline; parallel CE-01                                             |
| CE-03  | Durable admission and atomic settlement through protected commands | 1                                  | M4 / pgTAP 40                              | CE-01; Publish M1/M2 contracts; M3 merge frontier                                      |
| CE-04  | One member worker executes only admitted work                      | 1 authoring / 2 completion         | —                                          | CE-01, CE-02, CE-03                                                                    |
| CE-05  | Committed batches survive lost parent and child handoffs           | 1 authoring / 2 completion         | —                                          | CE-02, CE-03; Publish initial event registered                                         |
| CE-06  | Crust connection health is live in Settings                        | 1                                  | M5 / pgTAP 41                              | CE-02, CE-03; M4 merge frontier                                                        |
| CE-07  | Bounce applications, truthful facets and figures                   | 1                                  | M7 / pgTAP 43                              | CE-03, CE-06; Publish M6 merge frontier                                                |
| CE-08  | Current-generation Retry action for the Members card               | 2                                  | —                                          | CE-04, CE-05, CE-07; PUB-05 shell/agreed button contract                               |
| CE-09  | Worker and recovery runtime fault proof                            | 2                                  | —                                          | CE-04, CE-05, CE-06                                                                    |
| CE-10  | Cross-project safety and bounce seam proof                         | 3                                  | Existing suites extended; no new migration | CE-07; SND-05, SND-08, SND-13 actual consumers                                         |
| CE-11  | Integrated local CPL acceptance and handoff                        | 2                                  | —                                          | CE-08, CE-09, PUB-08, PUB-10; no Sending/live-entitlement dependency                   |
| CE-12  | Reviewed bounded probe and external proof dossier                  | 0 preparation; later external gate | —                                          | CE-01, CE-02; any live end-to-end exercise also needs CE-11 and explicit authorization |

CE-01 and CE-02 run concurrently with Publish and Sending's pure work. After
CE-02/03, CE-04, CE-05 and CE-06 may proceed in parallel on their named files;
registry/composition/reconciliation edits are serialized by leases. CE-07 waits
for M6 in the merge queue, even if its pure readers and tests are prepared sooner.
Wave 1 establishes M4/M5/M7; worker/recovery completion and CPL acceptance may
continue into Wave 2 beside Sending admission. Publish action exposure waits
for the actual registered consumer and recovery regardless of the wave label.
CE-10 may finish after CE-11: CE-11 proves Enrichment locally, whereas CE-10 is
still mandatory before accepting the integrated Sending/enrichment boundary.
Do not mark CE-10 done using CE-only substitutes for its actual Sending calls.

All proposed branches below start from `main` **after their listed dependencies
have merged** and target `main`. This gives an unambiguous base without inventing
a future SHA. If parallel work needs an unmerged predecessor, the integration
owner records the explicit predecessor branch, makes it the PR target, and
records any fan-in before work starts. Rebase downstream work onto the actual
merged result and rerun affected checks. The verified context SHA is not the
base SHA of a future branch. Record each actual 40-character base/head SHA and PR
in execution state at branch cut and after every rebase.

## Owned paths, shared leases and migration obligations

| Lease                                                                                                       | Owner / permitted handoff                                                                                                                                                                                |
| ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M4, M5, M7 SQL, matching suites, Prisma projection, revision and classification files                       | CE-03, CE-06, CE-07 respectively. One migration in flight per checkout. Mint timestamps only at the proper merge frontier through `pnpm db:migration:new`. No sibling creates these objects.             |
| Domain/application/integrations/testkit exports and package exports                                         | CE-01 publishes the enrichment contract; CE-02 and CE-03 request small serialized export edits. Publish/Sending may consume public exports, not deep imports.                                            |
| `apps/workflows/src/app/api/inngest/route.ts`, composition roots and `reconcile-provider.ts`                | CE-04/05/06 integrate their changes one at a time; Sending later receives the merged extension. Keep existing A2/A3/A4 event ownership and Instantly behavior intact.                                    |
| `apps/web/src/features/outreach/members-*` and Publish copy                                                 | Publish owns layout, base/batch coordinator, button and result rendering. CE-08 owns `enrichment-actions.ts` and supplies facet/action contracts; coordinate the import without taking over those files. |
| Settings component, enrichment data loader and Crust copy                                                   | CE-06 owns the card/probe surface; CE-07/08 coordinate later figures/reason updates. Reserve the exact `en.json` namespace edits while another project changes the same catalogue.                       |
| `apps/web/e2e/outreach-fixture.ts` and shared test runners                                                  | Publish M2 → Enrichment M4 → Sending M9 in sequence. CE-03 defines synthetic enrichment facts; CE-09/11 extend shared runner cases under a lease, never rewrite another slice's cases.                   |
| Supabase/Docker, local member state, browser ports 3100/3101, runtime/dev ports 3000/3001 and Inngest ports | One QA-runbook lease for reset/foundation/runtime/browser work. Separate worktrees do not isolate those resources. Parallel workers may run pure unit checks only while the lease is held.               |
| `.claude/`, unrelated uncommitted files, hosted configuration and secrets                                   | Outside this plan's ownership. Preserve them. No ticket inherits permission to read credentials, activate a provider or call a hosted database.                                                          |

Every owned migration includes its protected grants, default-deny RLS,
constraints/indexes, history/replay rules, Prisma projection, backup/retention
classification, catalogue assertions and compatibility checks. M4 and M7 advance
WORKER_MIN; M5 does not. MAX advances at every migration; Enrichment does not
move WEB_MIN. Relevant catalogue suites 01/02/03 are updated with M4 as alignment
requires. The shared Company/Person lock order includes triggers and foreign-key
effects; describe and test those, not just explicit `FOR UPDATE` statements.

## Delivery tickets

### CE-01 — Strict personal-email adapter and realistic fakes

**Branch/base:** `feat/enrichment-personal-email-contract` from `main` after the
accepted planning baseline. **Depends on:** none beyond that baseline.
**Owner:** Enrichment adapter owner. **Migration:** none.

**Outcome:** An injected adapter can turn exactly one stored profile URL into a
bounded, typed personal-email result or controlled failure without losing safe
cost/rate metadata. It is callable in tests without production composition.

**Owned paths/leases:** New `packages/application/src/contact-enrichment-port.ts`,
domain outcome/selection helpers, `packages/integrations/src/outreach/crust/`,
synthetic Crust fixtures and testkit fake behavior; corresponding tests and
public exports. Remove or adapt the unused old port only after checking all
consumers. Lease shared exports with CE-02/03.

**Acceptance criteria:** Adapter tests assert the exact endpoint,
version header and personal-email-only request projection; singleton response
and input association; full-confidence singleton match; no match, multiple
matches and uncertain identity; deliverable/catch-all/unknown/invalid and missing
status; malformed bounded arrays and unrelated envelopes. Test current-response
selection so a protected old verified row cannot manufacture a new hit, and a
bounced row cannot be resurrected. All failure classes retain validated finite
fractional credits and safe request tokens, with unknown credits distinct from
zero; reset is a duration. Check pre-dispatch deadline versus lost post-dispatch
answer, no library retry, discarded business data, and success/error canaries
through telemetry and serialized results.

**Exit/recovery:** Exported contracts and realistic synthetic fixtures pass
targeted domain/application/integrations/testkit checks. Mark fixtures
Documented/synthetic; no observed fixture or live mapping proof is claimed.
Revert this isolated unused capability if needed; do not loosen parsing to make
a fixture pass. **Traceability:** V1-OUT-18/56/59/60/67; requirements B/C/F;
architecture §3.3 and §5; screens §C vocabulary.

### CE-02 — Account discovery and configuration fail closed

**Branch/base:** `feat/enrichment-account-discovery` from `main` after planning.
**Depends on:** parallel CE-01; reconcile the shared public vocabulary before
merge. **Owner:** Enrichment connection owner. **Migration:** none.

**Outcome:** A configuration-aware discovery capability distinguishes missing
configuration, endpoint/field entitlement, credit/auth failures and valid
discovery without dispatching contact enrichment.

**Owned paths/leases:** Crust account client/schema tests; `packages/config/src`
workflow schema and public exports; `.env.example` variable name; workflows-only
composition module and unavailable port. Coordinate the Crust integration export
with CE-01. Update configuration documentation through its canonical owner.

**Acceptance criteria:** Validate `endpoints[].status` and both required
personal-email/status field grants, including contradictory/missing grants,
unrelated sourcing entitlement, malformed discovery, unknown credits and 429
reset. Missing key builds no adapter and makes no request. Test 401/402/403,
revocation, transient failure and configuration exposure boundaries. Probe code
has bounded deadlines, no fallthrough to a paid endpoint and no automatic
retry inherited from Instantly. Provider-free test environment excludes the new
key as it excludes existing provider keys.

**Exit/recovery:** Local discovery and unavailable-port tests pass; construction
alone has no network effect. If discovery is shown to be billed, the scheduled
probe remains disabled until its reviewed daily gate exists; do not silently
incur cost. **Traceability:** V1-OUT-58/63/66; requirements H/K;
architecture §3.3/3.5; screens SE1–SE6.

### CE-03 — Durable admission and atomic settlement

**Branch/base:** `feat/enrichment-durable-admission` from `main` containing CE-01
and Publish M1–M3. **Depends on:** CE-01; M1/M2 contracts and M3 merge frontier.
**Owner:** Enrichment persistence owner. **Migration:** M4
`contact_enrichment_ledger`; pgTAP 40.

**Outcome:** Worker-authorized application calls can register committed work,
reuse or admit a possible paid call, and settle its attempt, effect, contact,
membership and work atomically. Active Members can request only a factual,
current-generation Retry. The protected command boundary is independently
testable before workflow wiring.

**Owned paths/leases:** M4 and suite 40; `enrichment_policy`, batch generation/
request/halt fields, `enrichment_work_items`, `enrichment_call_gate`, widened
attempts; register/claim/complete/fail/halt/retry/recover functions; application
commands, repository/worker-database adapter and completion-delegating effect
executor; Prisma/revision/catalogue/classification files. Lease the shared
outreach fixture. Publish's initial event and suppression helpers stay owned by
Publish; Sending's generic claim-token extension remains M9-owned.

**Acceptance criteria:** Exercise real protected functions as the
worker and unauthorized web login, with active-pair/scope refusals for Retry.
Prove canonical initial intent before/after M4, generation replay and pinned
Retry subsets; no work for absent/conflicting intent. Test suppression/lifecycle
rechecks, 90-day reuse, same-person guard, five admitted attempts across rolling
24 hours and all generations, no attempt for a definite no-call result,
publication ordering and account halt. The durable gate allows no future
booking: six seconds after release/expiry, 40-second permit, 30-second dispatch
deadline, provider cooldown and 60-second person spacing. Expired admission
remains possible paid cost; one automatic ambiguity replacement per generation
does not reset the rolling budget. Prove stale-token completion, callback and
failure write nothing; effect/business settlement commits together or not at
all. Test simultaneous Retry, exact replay before clearing a halt, active
siblings/in-flight settlement refusal, and eventual explicit Retry after a
terminalized ambiguous attempt.

**Exit/recovery:** M4 replay, pgTAP 40, repository/effect conformance and schema
checks pass under the shared QA lease. Existing Sending executor tests remain
green. Pause consumers on a failed migration/settlement proof; use a forward
repair after merge, preserving intents, attempts, costs and ambiguity. Never
delete claims or reset budgets to unblock the queue. **Traceability:**
V1-OUT-17/55/57/58/65/67/68; requirements A/D/E/J; architecture §3.1/3.2.

### CE-04 — One member worker executes only admitted work

**Branch/base:** `feat/enrichment-member-worker` from `main` containing CE-03.
**Depends on:** CE-01, CE-02, CE-03. **Owner:** Enrichment worker owner.
**Migration:** none.

**Outcome:** `enrich-campaign-member-v1` advances one durable work item through
the real command port and a provider port. Re-entry always rechecks eligibility
and obtains a current call permit before a fresh dispatch.

**Owned paths/leases:** New member worker and tests, sensitive application
orchestration, workflow composition and registry registration under an exclusive
lease. The same introducing PR updates the exact function list/count in
`scripts/local/verify-workflow-runtime.ts` and relevant readiness assertions in
`.github/workflows/deploy-staging.yml` and `deploy-production.yml`; these checked
assertions currently expect 20 functions. Do not defer registration compatibility
to CE-09. Use the application/database ports from CE-03; no second business writer.

**Acceptance criteria:** Inject a fake clock, fake Crust port and
database outcomes; prove delayed scheduling cannot use an expired permit and
resumed work cannot bypass suppression, reuse, rolling budget or cooldown.
Exercise accepted/miss/account halt/400/429/5xx/malformed/lost-answer paths,
takeover, crash before and after response, and stale `onFailure`. A second
ambiguity stops automatic calls; unrelated members retain committed progress.
Inspect every `step.run` return and event payload with personal-data canaries:
the profile URL, addresses and provider body stay inside one sensitive step.
Inngest throttle/concurrency is only an optimization; dispatch-start assertions
use the durable gate. No SDK or hidden HTTP retry.

**Exit/recovery:** Worker tests, public export checks and production composition
tests, including exact runtime/deployment registry assertions, pass with no
provider configured. Production registration may land only
with its schema floor and unavailable behavior. On interruption leave durable
work/attempt state for CE-05 recovery; do not dispatch directly from a catch
block. **Traceability:** V1-OUT-17/55/57/58/60/67; requirements A/B/D/F;
architecture §3.2/3.4; screens §C controlled outcomes.

### CE-05 — Committed batches survive lost handoffs

**Branch/base:** `feat/enrichment-durable-fanout` from `main` containing CE-03.
**Depends on:** CE-02, CE-03 and Publish's initial event registry contract; parallel
CE-04/06 on separate files. **Owner:** Enrichment recovery owner.
**Migration:** none; uses M4 state/functions.

**Outcome:** `enrich-publication-v1` and the enrichment recovery step deliver
generation-bound child work even when the initial parent was never consumed,
without creating another business intent or double-spending after redelivery.

**Owned paths/leases:** Parent worker, child event schema and registry tests,
dispatch/recovery adapters and tests; serialized extension to existing
`reconcile-provider-v1`. Publish owns the generic outbox event; the child event
is Inngest-only. The introducing PR updates the exact function list/count in
`scripts/local/verify-workflow-runtime.ts`, registry tests and relevant staging/
production readiness assertions under the integration lease; CE-09 does not
inherit an intentionally failing registry. No third enrichment worker id or
dispatcher lane.

**Acceptance criteria:** Start with a committed batch and zero work
rows, before and after M4, and recover from its exact canonical outbox UUID.
Exercise absent parent, partial fanout, transport-accepted/no-claim parent and
child, acknowledgement loss, late old-generation delivery and replay beyond
Inngest's finite dedupe window. Intentional recovery increments the persisted
parent/child ordinal in both transport event id and `step.sendEvent` step id;
transport retry reuses its ordinal. Old acknowledgements cannot complete a
newer ordinal. Test separate bounded oldest-first scans of 100 batches and 100
items, no starvation, two-redrive exhaustion to factual `dispatch_failed`, and
processing claims routed to attempt recovery rather than missing-fanout logic.
An account or lifecycle halt is not cleared by a healthy probe or un-archive.

**Exit/recovery:** Exact registry compatibility and recovery tests pass; failed probes
or recovery steps do not replay Instantly reconciliation. If transport remains
unavailable, retain canonical intent and expose durable exhaustion/Retry;
never manufacture a paid attempt or infer failure from age alone.
**Traceability:** V1-OUT-17/58/65/68; requirements A/D/J/K;
architecture §3.1/3.2/3.4; screens §C dispatch failure and slow pending.

### CE-06 — Crust connection health is live in Settings

**Branch/base:** `feat/enrichment-connection-settings` from `main` containing
CE-02/03. **Depends on:** CE-02, CE-03 and M4 merge frontier.
**Owner:** Enrichment connection/UI owner. **Migration:** M5
`provider_connection_probe_crust`; pgTAP 41.

**Outcome:** A bounded discovery step persists Crust connection truth and an
active Member can read it in the second shipped Settings ConnectionCard.

**Owned paths/leases:** M5 and suite 41; parameterized provider probe command,
protected connection summary and repository; Crust reconciliation step;
`settings-enrichment-data.ts`, Settings component/tests and Crust message keys.
Coordinate shared `config_json`, reconciliation and catalogue files.

**Acceptance criteria:** All existing Instantly probe cases and grants
remain valid; observations merge only owned config keys and preserve webhook
subscription data and a revoked row. Test no row versus observed disconnected,
endpoint/field denial, refused credential, no credits, unknown credits, 429,
transient/malformed discovery and read failure. Missing configuration remains
disconnected even after a batch halt. Health may recover without clearing a
batch halt. SE1–SE6 render the shipped tone, reason, last-check and polite live
region. The later full figures implementation is CE-07: before it exists,
return an explicit unavailable figures facet, never fictional zero attempts.

**Exit/recovery:** pgTAP 41, connection adapter tests, component tests and
targeted Playwright plus computer-use review pass. A failed optional health read
does not erase available figures; failed figures do not invent health. Keep the
unavailable/degraded view if configuration or entitlement is absent. Record any
observed charged-discovery evidence as a schedule gate, not permission to keep
polling. **Traceability:** V1-OUT-58/61/66; requirements G/K;
architecture §3.5; screens SE1–SE6 and accessibility.

### CE-07 — Bounce applications, truthful facets and figures

**Branch/base:** `feat/enrichment-bounce-facets` from `main` containing CE-03/06
and Publish M6. **Depends on:** M6 merge frontier; consumes Publish's facet
port/coordinator. **Owner:** Enrichment projection owner. **Migration:** M7
`contact_invalidation`; pgTAP 43.

**Outcome:** A persisted hard-bounce observation can invalidate a contact and
apply each affected membership projection independently; Members and Settings
read complete, consistent enrichment facts and honest denominators.

**Owned paths/leases:** M7 and suite 43; `contact_bounce_applications`, worker-only
invalidation function, `ContactInvalidationStore` and application use case;
full enrichment facet and global figure readers/repository; Settings figures
component and tests. Lease Settings/messages after CE-06. Publish owns Members
layout and the same-handle read coordinator; Sending owns delivery evidence.

**Acceptance criteria:** Test two enrolled memberships bouncing
successively after one global invalidation, exact receipt replay without another
audit, a new observation, completed late bounce, older enrollment/new selection,
cross-Company eligible invalidation and untouched other enrolled memberships.
Preserve first invalidation time; do not select another address or create
suppression. Facets report current work generation/request, factual Retry
eligibility and unknown recovery time without inventing attempts. Prove one
supplied repeatable-read/read-only handle with sequential savepoint-protected
reads, full-scope summaries on empty/out-of-range pages, and unavailable missing
history. Test product reuse/blocked exclusion and late-bounce numerator; first
100 stable cohort and latest 100, 99/100/101 boundaries, uncertain/error
exclusion and shared-contact bounce effects. Credits use all known recorded
costs over immutable verified-personal attempts, with missing-cost count and
zero denominator unavailable. Settings SE7–SE10 remains readable during health
failure; no threshold or automatic vendor action.

**Exit/recovery:** pgTAP 43, repository/figure tests and targeted UI checks pass;
hand the exact use-case result and evidence-association schema to Sending M12.
Missing Sending consumers do not prevent local receipt tests, but are not proof
of that integration. Roll forward from projection defects using retained
delivery/receipt/contact evidence; never rewrite immutable attempts to adjust a
figure. **Traceability:** V1-OUT-55/60/61/69; requirements E/F/G/L;
architecture §3.6/3.7; screens SE7–SE10 and §D.

### CE-08 — Current-generation Retry action for the Members card

**Branch/base:** `feat/enrichment-batch-retry-ui` from `main` containing CE-04/05/07
and PUB-05's shell/agreed button contract. **Depends on:** CE-04's registered
member worker, CE-05, CE-07 and PUB-05; PUB-09 consumes this action and is not
a predecessor. **Owner:** Enrichment action/UI owner.
**Migration:** none.

**Outcome:** The protected Retry action and result contract are ready for
Publish to connect to its Members card, without resubmitting successful members,
dismissing ambiguity or clearing a newer halt.

**Owned paths/leases:** `apps/web/src/features/outreach/enrichment-actions.ts`,
action and result tests, enrichment reason keys and scoped browser cases.
PUB-09 adds the import/button wiring in its owned batch-summary file after
this handoff; the action does not take over Members data assembly or add a
temporary public route.

**Acceptance criteria:** The action carries batch id, expected current
generation and a new idempotency key through active-pair authorization. Double
click and exact replay return the same intent. Test stale generation, revoked
Member, foreign Role/batch, rolling-budget next time, in-flight sibling,
recovering attempt, no eligible failures and terminalized ambiguity followed by
an allowed explicit Retry. Reload after success and failure; prove counts and
reasons come from the protected facet and all successful/true-miss/blocked
members remain untouched. Slow pending has no Retry button; automatic retry is
plain text; missing facet is unavailable. No manual address input or per-member
enrich button. Keyboard/focus, batch-specific accessible name and live-region
announcements match screens.

**Exit/recovery:** Server-action and result/component contract tests pass.
Hand the action, fixture states and browser assertions to PUB-09; mounted-route
Playwright and computer-use acceptance happens in PUB-09/CE-11 after that binding,
not against a temporary test route. On stale state, refetch and preserve the
newer generation; do not mint another request automatically. A failed response
after commit retries its existing idempotency key. **Traceability:** V1-OUT-58/64/65/68;
requirements D/I/J; architecture §3.2/3.7; screens §C/accessibility and Publish
PS26/PS27 batch controls.

### CE-09 — Provider-free worker runtime fault proof

**Branch/base:** `test/enrichment-runtime-recovery` from `main` containing
CE-04/05/06. **Depends on:** CE-04, CE-05, CE-06.
**Owner:** Enrichment runtime QA owner. **Migration:** none.

**Outcome:** The real local dispatcher, Inngest registrations, protected worker
database and injected provider-free capability prove the durable workflow,
including interruption recovery; unit-test mocks alone do not close this ticket.

**Owned paths/leases:** Extend `scripts/local/verify-workflow-runtime.ts` and its
tests, registered worker test composition, synthetic fixture helpers and
canary assertions. Use the existing provider-free environment and command; no
alternate runnable path that can inherit provider credentials. Reserve the
whole runtime/database lease and shared runner edits.

**Acceptance criteria:** Drive a synthetic committed Publish intent
through the generic dispatcher and both workers; persist a hit, true miss,
account halt and bounded error; verify other dispatcher lanes do not claim the
event. Kill/restart at registration, child acknowledgement, admitted dispatch
and post-response/pre-settlement boundaries. Prove zero-work recovery,
ordinal redrive, no stale-generation writes, no fabricated no-call attempts,
unchanged budgets and safe persisted Inngest results. A fake-clock contention
test measures actual dispatch starts across delayed retries/cooldown expiry;
no run exceeds ten per minute or the same-person spacing, and an expired permit
never starts a request. Retain existing runtime canaries and prove Crust failures
do not duplicate an Instantly probe/order.

**Exit/recovery:** The extended existing `pnpm test:integration` and relevant
foundation checks pass under the QA recipe. Evidence includes exact SHA,
scenario counts, sanitized run ids and cleanup result. Resume the named failed
scenario from durable state for diagnosis; do not reset shared data until its
lease and evidence are secured. **Traceability:** V1-OUT-17/55/58/60/67/68;
requirements A/B/D/E/F/K; architecture §6 recovery cases.

### CE-10 — Cross-project safety and bounce seam proof

**Branch/base:** `test/enrichment-sending-safety-seams` from `main` containing
CE-07, SND-05 (M9), SND-08 (M10) and SND-13 (actual bounce consumer after M12).
**Depends on:** CE-07, SND-05, SND-08 and SND-13; SQL M12 alone is insufficient;
does not block CE-11's independent local acceptance.
**Owner:** Enrichment QA owner with Publish/Sending reviewers.
**Migration:** none; extend assigned suites and shared concurrency harness.

**Outcome:** Real concurrent SQL transactions prove the shared lock contract and
the Sending-to-Enrichment bounce use case across the final consumer boundaries.

**Owned paths/leases:** CE suites 40/43, repository/effect conformance tests and
existing local SQL-concurrency harness extensions under the common database
lease. Sending owns its webhook/delivery tests; coordinate cases and references.

**Acceptance criteria:** Run two-session reuse versus invalidation,
release versus invalidation, suppression versus admission/settlement, Retry
versus completion, and stale takeover completion. Trace implicit trigger/FK
locks and assert completion without deadlock, no invalid selection and no
post-suppression eligibility. Exercise a provider response that arrives after
suppression: permitted contact/cost evidence survives while the membership
stays blocked. Verify M9's shared effect-store extension preserves CE atomic
settlement and existing consumers. Through Sending's real hard-bounce reducer,
prove per-observation/member/contact receipt semantics, soft-bounce exclusion,
completed late bounce and old-address evidence after reassignment. A failed
application after delivery persistence must replay to finish the membership
projection; a previous global invalidation must not suppress that replay.

**Exit/recovery:** Actual consumer integration and concurrency evidence pass
before the combined Sending release is accepted. Until then record this ticket
as waiting on the named dependency, not done from a mocked consumer. Keep
unresolved observations replayable and block unsafe release; do not manually
repair a selected address. **Traceability:** V1-OUT-55/57/69; requirements
A5/E/L; architecture §3.2/3.6 and alignment shared locks/effect store.

### CE-11 — Integrated local CPL acceptance and durable handoff

**Branch/base:** `test/enrichment-cpl-acceptance` from `main` containing CE-08/09,
PUB-08 and PUB-10. **Depends on:** CE-08, CE-09, PUB-08 export UI and PUB-10
public Publish (including PUB-09 mounted Members/Retry integration); CE-10
remains a separate integrated-Sending gate.
**Owner:** Enrichment acceptance owner and independent reviewer.
**Migration:** none.

**Outcome:** A fresh operator/agent can reproduce the complete local enrichment
experience and recover an interrupted batch using persisted truth, with no
real candidate data or provider calls.

**Owned paths/leases:** Enrichment browser scenarios and synthetic SQL fixtures,
acceptance evidence references, this plan's completion notes and canonical
implementation-boundary updates handed to the integration/document owners.
Reserve browser/database ports and the shared outreach fixture.

**Acceptance criteria:** From a synthetic Publish, review partial
progress, reuse, miss, slow pending, failure and Retry after reload. Inspect
Settings SE1–SE10 and the Members aggregate before 100/at 100/after a bounce,
unknown costs and optional read failure. Test active/revoked authorization,
same-snapshot empty-page totals and a healthy connection with a still-halted
batch. Exercise Publish's existing bounced-member export handoff without
building a Candidates drawer or leaking the dead address onto a list. Run
Playwright in the repository-required production/development lanes and inspect
the actual UI through computer use at required viewports: keyboard navigation,
focus, announcements, semantic tones, overflow and truthful unavailable states.
Record screenshots/traces with reserved synthetic identities only.

**Exit/recovery:** Required package, schema/foundation, runtime and browser
checks pass on the recorded head; independent review resolves failures. The
handoff lists local delivery complete separately from CE-10 and external gates.
Update current/live documentation only for behavior actually implemented.
When a check fails, retain its evidence and return to its owning ticket rather
than weakening the scenario. **Traceability:** V1-OUT-17/18/55–69; screens
SE1–SE10, §C/§D/accessibility; architecture §6.

### CE-12 — Reviewed bounded probe and external proof dossier

**Branch/base:** `feat/enrichment-operator-probe` from `main` containing CE-01/02.
**Depends on:** CE-01, CE-02 for tooling; CE-11 and explicit authorization for
any live end-to-end batch. **Owner:** Enrichment probe author; Tharsihan owns
operator execution/paid authorization. **Migration:** none.

**Outcome:** An operator can review a concrete, bounded script and evidence
checklist before choosing whether to make the permitted provider observations.
The code can be accepted locally while unavailable external proof stays open.

**Owned paths/leases:** Planned `scripts/providers/crustdata-probe.ts`, script
tests and sanitized fixture convention; readiness evidence linked from shared
execution state. Do not rewrite the dated original spike report.

**Acceptance criteria:** With injected fetch only, verify missing key
exits without network; Phase A calls only account endpoints/credits; Phase B
requires explicit interactive approval and one operator-chosen synthetic-safe
public URL, performs at most one contact request within the signed two-credit
bound, and never retries it. Enforce deadlines and refuse paid dispatch if that
bound cannot be established. Output only allowed shape/count/status/credit
evidence and sanitized replacement-address fixtures; test malicious response
strings, error paths and secret/profile canaries. The script is never a CI,
cron, web action or implicit architectural check.

**Exit/recovery:** Local script tests and review complete the tooling deliverable.
The external dossier separately needs dated endpoint plus required-field
entitlement, actual URL correspondence/canonicalization, personal status/response
shape, billing/rate headers and licence scope for cross-Company reuse, followed
by an explicitly authorized bounded live batch. If a gate is unavailable,
record exactly which evidence is missing and keep provider work controlled;
do not mark live verification passed or waive it. A lost paid response is
possible spend, not permission to repeat Phase B. **Traceability:** V1-OUT-63;
requirements H and §7; architecture §3.8 and residual gates.

## Validation, rollout and recovery handoff

The QA runbook owns complete commands and prerequisites. These existing command
entry points were checked in root/package manifests: targeted package tests
such as `pnpm --filter @provena/integrations test`, `pnpm test:scripts`,
`pnpm test:integration`, `pnpm test:e2e`, `pnpm check` and
`pnpm check:foundation`. The last resets local Supabase and is serialized.
Implementation must extend the checked provider-free runner for new scenarios;
do not invent a command and then cite it as existing proof. Required SQL, drift,
Prisma, access, production builds and browser lanes remain part of the shared
recipe. UI tickets require both automated Playwright assertions and observed
computer-use evidence; a screenshot alone does not prove durable recovery.

Merge migrations in the binding global order, including
M9 → M9.C1 → M9.C2 → M9.C3 → M9.C4 → M10. M9.C1 must be rebased onto the exact
merged M9 head and pass both zero-to-head replay and previous-main-to-head
upgrade validation; later corrections repeat that process from their immediate
predecessor. Before enabling each consumer,
verify its actual schema floor and registered event compatibility. Missing
configuration/entitlement is an expected visible state; healthy probe state
does not resume a halted batch. Keep failed/held/ambiguous work and committed
outbox history for controlled recovery, and use only the guarded Retry command
when it reports eligibility. Never zero paid budgets, reopen attempts, delete
effects, change a contact manually or unconditionally replay a paid call.

Forward migrations and consumer rollback are separate decisions. If a code
rollback cannot understand already-written generations or receipts, stop that
consumer and retain the newer compatible reader/recovery path instead of
downgrading durable data. Verify recovery after restart before releasing the
resource lease. Hosted migration, entitlement activation, real enrichment and
the first real send have their own explicit authorization; no PR or green local
test provides it.

Before compaction, handoff, branch rebase or stopping an active ticket, update
execution state with:

- Stable CE id, status, owner, Linear/PR links, exact branch/base/head SHAs and
  whether the tree contains uncommitted work.
- Completed acceptance cases and exact command/result/evidence references;
  never substitute a planned command for a run.
- Migration logical position and actual filename, compatibility changes and
  the next allowed merge frontier.
- Files and shared resources leased, retained local scenario identifiers and
  the cleanup/recovery owner; no secrets, addresses or raw provider responses.
- Remaining failure, dependency or external gate; the next concrete action and
  whether it needs a new authorization. Preserve unrelated work and do not
  resume by resetting state or rereading credentials.

The receiving agent reads AGENTS, execution state, this ticket and the changed
code/tests, verifies the recorded head and resource lease, and continues from
the last unproven acceptance case. It does not restart paid work or reconsider
settled product decisions merely because context was compacted.

## Planning validation and progress

This plan is Active for delivery: its ticket dependency/ownership map passed
integrated independent review. Implementation has not started. Planning validation consists
of scoped formatting, whitespace and local-link checks; no implementation,
migration, provider, hosted or browser acceptance run is represented as done.
The integration owner records actual results and review findings in execution
state; finalized Linear links are indexed below. All CE ticket states remain planned until that
owner records an explicit transition with evidence.

## Linear ticket index

Finalized issue links from the [shared Linear map](../outreach/linear-map.json).
Implementation has not started; phase acceptance and dependencies remain above.

| Stable key | Linear issue                                                                                                      | Phase title                                          |
| ---------- | ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| CE-01      | [PRO-110](https://linear.app/provena-os/issue/PRO-110/ce-01-strict-personal-email-adapter-and-realistic-fakes)    | Strict personal-email adapter and realistic fakes    |
| CE-02      | [PRO-111](https://linear.app/provena-os/issue/PRO-111/ce-02-account-discovery-and-configuration-fail-closed)      | Account discovery and configuration fail closed      |
| CE-03      | [PRO-112](https://linear.app/provena-os/issue/PRO-112/ce-03-durable-admission-and-atomic-settlement)              | Durable admission and atomic settlement              |
| CE-04      | [PRO-113](https://linear.app/provena-os/issue/PRO-113/ce-04-one-member-worker-executes-only-admitted-work)        | One member worker executes only admitted work        |
| CE-05      | [PRO-114](https://linear.app/provena-os/issue/PRO-114/ce-05-committed-batches-survive-lost-handoffs)              | Committed batches survive lost handoffs              |
| CE-06      | [PRO-115](https://linear.app/provena-os/issue/PRO-115/ce-06-crust-connection-health-is-live-in-settings)          | Crust connection health is live in Settings          |
| CE-07      | [PRO-116](https://linear.app/provena-os/issue/PRO-116/ce-07-bounce-applications-truthful-facets-and-figures)      | Bounce applications, truthful facets and figures     |
| CE-08      | [PRO-117](https://linear.app/provena-os/issue/PRO-117/ce-08-current-generation-retry-action-for-the-members-card) | Current-generation Retry action for the Members card |
| CE-09      | [PRO-118](https://linear.app/provena-os/issue/PRO-118/ce-09-provider-free-worker-runtime-fault-proof)             | Provider-free worker runtime fault proof             |
| CE-10      | [PRO-119](https://linear.app/provena-os/issue/PRO-119/ce-10-cross-project-safety-and-bounce-seam-proof)           | Cross-project safety and bounce seam proof           |
| CE-11      | [PRO-120](https://linear.app/provena-os/issue/PRO-120/ce-11-integrated-local-cpl-acceptance-and-durable-handoff)  | Integrated local CPL acceptance and durable handoff  |
| CE-12      | [PRO-121](https://linear.app/provena-os/issue/PRO-121/ce-12-reviewed-bounded-probe-and-external-proof-dossier)    | Reviewed bounded probe and external proof dossier    |

## Members ordering implementation clarification — 2026-09-07

[The shared ordering contract](../outreach/member-ordering.md) assigns the
existing protected base-reader extensions to PUB-07/M6 and CE-07/M7; SND-16/M13
preserves the composed result. Each database owner sorts before pagination and
retains M2 authorization/snapshot/summary regressions. PUB-09/PUB-11 consume that
order without client re-sorting or unbounded all-Member hydration. This preserves
signed D16 and the thirteen-migration merge order.

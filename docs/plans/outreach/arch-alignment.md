# Architecture alignment — Publish · Contact Enrichment · Sending — revision 3.3

**Status:** Binding planning contract, revision 3.3, 2026-09-08. The owner
accepted Publish/Enrichment revision 4 and Sending revision 4.1 for delivery
planning. Revision 3.3 allocates four reviewed forward-correction positions
between M9 and M10. They do not change settled product behavior, the thirteen
logical M1–M13 ownership positions or pgTAP allocation. Provider proof remains
required before activation, including the campaign all-email limit, dated
window and counter-preserving controls.

Revision 3.3 was reviewed against main
`6e52836cfcc022682defa77499e7ca8f5c11b57b`, 2026-09-08. Main contains logical
M1–M9 through `20260908020000`; that Git history is not evidence that a hosted
database has applied it. Suites remain **37–50** and global MIN remains
`20260828111059`. A2/A3/A4 keep their event lanes; registered Outreach events use
the generic lane. Pending correction branches and later migration objects are
not made live by this planning amendment. The
[execution plan](./execution-plan.md) owns ticket scheduling and current checks;
the [due-diligence ledger](./architecture-due-diligence.md) preserves historical
findings and provider evidence limits.

**Execution reconciliation, 2026-09-07:** main PR312 independently added
`20260907045029_improve_strategy_filter_coverage.sql` and used suite38, which
this plan already reserves for Publish M2. Integration preserves every Outreach
allocation below and renames that Strategy-only suite to
`51_strategy_generation_prompt_v6.test.sql`, the first unreserved number. Its
assertions and migration remain unchanged. The Strategy migration sorts between
actual M2 and M3; the thirteen Outreach slots and compatibility-floor positions
are unchanged. Current implementation evidence is in the
[implementation checkpoint](./implementation-state.json).

## 1. Thirteen migrations, one ownership sequence

Positions, owners and compatibility-floor positions are unchanged. The current
reserved pgTAP range is 37–50. Mint
timestamps in merge order with `db:migration:new`; these are logical positions,
not executable migration filenames.

| #   | Migration (owner)                                         | Owned contents, including corrective additions                                                                                                                                                                                                                                                                                                                                                                                                                  | Depends on | pgTAP           |
| --- | --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | --------------- |
| 1   | `member_blocked_reason` (Publish)                         | Membership blocked-reason/coherence checks; drop hook/personalization columns; suppression body writes `suppressed`; safety phase gains `publish`                                                                                                                                                                                                                                                                                                               | —          | 37              |
| 2   | `publish_campaign_members` (Publish)                      | Batch request hash and canonical `excluded_json`; `campaign_batch_dismissals`; SQL normalizers and forward/reverse suppression matchers; **suppression body replaced again** for all normalized matching people and Company scope; serialized Publish/replay; ready/member/batch reads and dismissal; membership-sourced `transition_candidate` guard; seed/registry edits                                                                                      | 1          | 38 (+06 edited) |
| 3   | `launch_gate_counts_email_eligible` (Publish)             | `launch_campaign` counts eligible members; `load_role_outreach_summary` gains `member_counts_json`; **WEB_MIN**                                                                                                                                                                                                                                                                                                                                                 | 2          | 39              |
| 4   | `contact_enrichment_ledger` (Enrichment)                  | Attempt evidence/credits, active-Person uniqueness, work/claim/permit references; `enrichment_policy`; batch generation/request/dispatch/halt columns; **`enrichment_work_items`, `enrichment_call_gate`**; register/claim/complete/fail/halt/retry/recover commands; completion-delegating effect executor and Crust provider vocabulary; **WORKER_MIN**                                                                                                       | 1, 2       | 40              |
| 5   | `provider_connection_probe_crust` (Enrichment)            | Parameterized connection probe with merged observed config; protected connection/figures read and Settings projection                                                                                                                                                                                                                                                                                                                                           | 4          | 41              |
| 6   | `heyreach_export` (Publish)                               | Private bucket; operation-aware object authorization; **INSERT/SELECT policies only**; export request identity/hash/unique key; `load_heyreach_export_replay`, candidates/create/history reads; immutable fresh upload identity; **export objects plus existing Members base export/order projection; WEB_MIN**                                                                                                                                                 | 2          | 42              |
| 7   | `contact_invalidation` (Enrichment)                       | **`contact_bounce_applications`** replay receipts; contact invalidation plus independently applied named-member projection and untouched-enrolled count; `load_enrichment_member_facets` with work/generation/Retry eligibility; extend the existing Members base ordering with factual current-generation failures; **WORKER_MIN**                                                                                                                             | 1, 4       | 43              |
| 8   | `sending_policy_and_ledger` (Sending)                     | Stored cap 30/ramp/window/thresholds and widened policy reader; `mailbox_send_ledger` with canonical policy-day/window snapshots; inbox halt fields; membership `first_sent_at`; reply `address_differs`; delivery/suppression vocabulary changes                                                                                                                                                                                                               | 1          | 44              |
| 9   | `provider_campaigns_and_launch_intents` (Sending)         | `provider_campaigns`, immutable `provider_campaign_transitions`, **`provider_campaign_serializations`, `provider_campaign_control_requests`**; durable ordered mutation ownership, `authorize_day` transitions and verified day/limit/window projection; shared effect claim-token/generation fencing with compatible existing consumers; launch on 3's text, pause/resume, transition readers/writers; widened operator-task function **and check constraint** | 3, 8       | 45              |
| 10  | `sequence_release` (Sending)                              | Enrollment Company/mailbox/batch/reassign fields and immutable mailbox trigger; **`send_release_batches`, `send_release_batch_members`, `send_execution_reservations`, `sending_address_ownership`**; frozen request replay/debits; exact-day authorized release and evidence-based settlement; no facet reader                                                                                                                                                 | 9          | 46              |
| 11  | `suppression_cascade_and_triggered_suppression` (Sending) | Company-scoped cascade preserving **1 → 2 → 11**; triggered suppression; **`enrollment_control_transitions`, `enrollment_holds`**; generation-fenced repeated stop/resume and readback writers; registered stop/resume intents                                                                                                                                                                                                                                  | 1, 2, 10   | 47              |
| 12  | `webhook_intake_and_observations` (Sending)               | Connection public routing id; fenced webhook intake/claim/finalization and identity matching; **`sending_observations`**, **`enrollment_conversations`** provisional mapping and thread binding; fact reducers; **`reply_classification_handoffs`**; fair durable resource-cursor progress; **WORKER_MIN**                                                                                                                                                      | 7, 10, 11  | 48, 49          |
| 13  | `sending_member_controls_and_reads` (Sending)             | Member stop/resume/reassign and mailbox resume; health evaluation; mailbox/Role/B-A1-READ projections; sole full Sending facet with empty-page-safe Role unmatched summary; Settings connection extension; **WEB_MIN**                                                                                                                                                                                                                                          | 12         | 50              |

Forward corrections after M12 include SND-15's `20260908063000` history/state
ports, Publish PS27's parallel `20260908070000` exact-download slice, then
SND-15's `20260908071000` worker-only webhook recovery with suite 66. The last
position discovers the connection's public route id, retains webhook identity
under `config_json.webhook`, and accepts a completed exact operator task as the
only resume transition subject. It raises MAX/WORKER_MIN, preserves WEB_MIN,
and may not enter the integrated chain before `070000`. Its worker-only
`authorize_sending_webhook_resume` command is the default-deny manual operator
transition; provider mutation remains in reconciliation.

SND-15's provider-state recovery follows at `20260908072000` with suite 67. It
adds no provider creation door: confirmed limit/window drift becomes a blocked
authorization plus an ordered Pause, definite absence becomes an unusable hold
and operator task, and active leads under durable suppression receive fresh Stop
intent, including canonical suppressed rows and replacement-campaign fencing.
A Paused drift readback advances the desired generation and records terminal
Pause truth so an older Activate/Resume cannot settle current. SND-16's
separately reserved `20260908065000` file sorts before 070/071/
072 when the branches compose; its later feature handoff position is not license
to reorder that already allocated migration.

**Depends on** tracks object dependencies only. Where one migration replaces a
function another migration also replaces — 7 replaces the reader 6 replaced —
the composition requirement is recorded in
[Members ordering](./member-ordering.md) and must be honoured in merge order
whatever this column says.

One migration is in flight per checkout. Across the original M1–M13 rows, MAX
advances on every row, WEB_MIN only at **3, 6, 13**, and WORKER_MIN only at
**4, 7, 12**; §1.1 defines the additional correction-floor changes. Catalogue
literals in suites 01/02/03 change at 2/4/8/9/10. Before a required
facet/function exists, its surface is explicitly unavailable; row 2 does not
raise WEB_MIN, and row 10 does not create a second Sending reader.
`webhook_inbox.provider_delivery_id` is **not** added.

Every listed table/column/function, including added work, permit, reservation,
control, observation and handoff objects, belongs to its row's complete database
change: protected grants/default-deny RLS, constraints/indexes and immutable
history rules, Prisma projection, catalogue/privilege tests, schema revision and
compatibility work, retention/backup classification and recovery coverage under
[the database contract](../../SUPABASE_IMPLEMENTATION.md). No new object is
exempt because it is called a queue or staging record. Protected evidence keeps
its sensitivity classification; events stay IDs-only. Exact slice obligations
remain in the respective architecture, and omissions block implementation review.

### 1.1 Reviewed forward-correction frontier after M9

Four defects discovered after M1–M9 merged require forward SQL before M10. The
following exact timestamps are reserved because they sort after merged M9
`20260908020000` and before unshipped M10 `20260908030000`. This is an explicit
exception to ordinary timestamp minting, approved before any correction merges;
none may be renamed after it is applied to a persistent environment.

| Position | Exact timestamp  | Owner / correction                                                       | Must merge after | Existing suites extended | Floor effect                       |
| -------- | ---------------- | ------------------------------------------------------------------------ | ---------------- | ------------------------ | ---------------------------------- |
| M9.C1    | `20260908021000` | Contact Enrichment correctness: settlement, retry and bounce facts       | M9               | 40, 43                   | MAX, runtime, WEB and WORKER to C1 |
| M9.C2    | `20260908022000` | Campaign/Sequences concurrency, provenance and draft recovery            | M9.C1            | Campaign suites          | MAX, runtime, WEB and WORKER to C2 |
| M9.C3    | `20260908023000` | SND-06 inactive Launch and ready-mailbox-join recovery over M9 controls  | M9.C2            | 45                       | MAX and WORKER to C3               |
| M9.C4    | `20260908024000` | PUB-08 exact campaign-wide never-exported LinkedIn-only count projection | M9.C3            | 42 and UI/E2E suites     | MAX and WEB to C4                  |

These are correction positions, not product phases, new Linear tickets, or
logical M14–M17. The thirteen-migration contract and suite ownership remain
M1–M13 and 37–50. M10 is admitted only after M9.C4, and M11 remains one coherent
logical migration rather than a silent sequence of corrective files.

The cumulative compatibility values after each delivery position are binding:

| After | MAX              | MINIMUM_RUNTIME  | WEB_MIN          | WORKER_MIN       |
| ----- | ---------------- | ---------------- | ---------------- | ---------------- |
| M9.C1 | `20260908021000` | `20260908021000` | `20260908021000` | `20260908021000` |
| M9.C2 | `20260908022000` | `20260908022000` | `20260908022000` | `20260908022000` |
| M9.C3 | `20260908023000` | `20260908022000` | `20260908022000` | `20260908023000` |
| M9.C4 | `20260908024000` | `20260908022000` | `20260908024000` | `20260908023000` |
| M10   | `20260908030000` | `20260908022000` | `20260908024000` | `20260908023000` |
| M11   | `20260908040000` | `20260908022000` | `20260908024000` | `20260908023000` |

Each owner rebases onto the exact merged predecessor, updates the migration's
revision literal and all cumulative compatibility/catalogue fixtures, and runs
both zero-to-head replay and previous-main-to-head upgrade validation. Copying
another branch's generated schema constants is not integration. Exact-head CI,
Database and independent review remain mandatory before the next position is
admitted. The dated read-only hosted-ledger observation for the four old pending
timestamps is recorded in [execution-state.md](./execution-state.md). It is
limited to the sole hosted project observed on 2026-09-08 and is not deployment
evidence. Release ownership must repeat the check if the environment inventory
or ledger can have changed before a correction file is renamed.

## 2. Shared contracts, owned once

| Contract                             | Owner and consumers                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Blocked vocabulary and domain parser | Publish 1; Enrichment and Sending consume the closed list. Bounce remains `blocked/email_bounced`, with selected contact cleared, distinct from LinkedIn-only.                                                                                                                                                                                                                                                             |
| SQL normalization                    | Publish 2 owns `normalize_linkedin_url`, `normalize_email`, `find_person_suppression(company_id, person_id)` and `find_suppression_person_ids(company_id, person_id, normalized_identifiers)`. Identifiers are loaded internally for the forward check; reverse resolution covers every effective existing-plus-supplied match. Enrichment 4 and Sending 10 call these helpers; no duplicate normalizer or identity merge. |
| Suppression body                     | Publish 1 fixes the reason, Publish 2 adds normalized all-Person resolution and shared locks, Sending 11 extracts the final Company-scoped cascade. Suites 37/38 remain green after 11.                                                                                                                                                                                                                                    |
| Identifier evidence hashes           | Publish 2's SQL `extensions.digest(normalized, 'sha256')`, `[{kind, sha256}]`; shared vectors in 38/40/46. No `hashCheckedIdentifiers` TypeScript helper.                                                                                                                                                                                                                                                                  |
| Launch body                          | Publish 3 then Sending 9 on 3's text; suite 39 survives. Launch creates inactive provider campaigns; every activation uses Sending 9’s current-day limit/window verification. The release worker owns every push, subject to provider proof gates.                                                                                                                                                                         |
| Bounce invalidation                  | Enrichment 7 owns `ContactInvalidationStore` and its use case. Sending's `process-webhook-inbox-v1` calls the use case after recording the bounce; replay cannot skip an unfinished member projection because the global contact is already invalid. Historical old-address bounces never block a successor using a different address.                                                                                     |
| Shared effect store                  | Existing foundation is current code. Enrichment 4's completion-delegating executor settles its attempt/effect atomically; Sending 9 owns the compatible shared claim-token/generation extension before Sending consumers. Test both paths; never assume the checked unfenced store already implements it.                                                                                                                  |
| Provider connection health           | Enrichment 5 owns the parameterized probe. Probe status stays separate from webhook state under merged `config_json`; no update discards subscription identity. Missing configuration remains disconnected.                                                                                                                                                                                                                |
| Members data and facets              | Publish 2 owns base/batch reads and the assembly coordinator; Enrichment 7 and Sending 13 implement its ports on the same supplied transaction handle. See §4.                                                                                                                                                                                                                                                             |
| Enrichment work, policy and Retry    | Enrichment 4 owns policy, actual-call admission, durable generations/dispositions and retry command/action; 7 exposes their facts. Publish owns the button and result rendering, never retry eligibility. See §5.                                                                                                                                                                                                          |
| Sending state/control                | Sending 8 owns canonical policy-day/window snapshots; 9 owns ordered provider mutations and day authorization; 10 owns release identity/address ownership and checks exact-day authorization; 11 owns repeated lead controls/holds; 12 owns observations and pending Triage handoff; 13 owns the full facet.                                                                                                               |
| Facet successor rule                 | Sending 13 projects the non-terminal enrollment when present, otherwise latest by `(created_at,id)`. A stopped/reassigned predecessor remains history. Pending handoff, attribution and identity conflict stay visible.                                                                                                                                                                                                    |
| Triage dependency                    | Sending 12 persists handoff pending state; Triage owns classifier acknowledgement/recovery and persisted matched/Unmatched surfaces. Until ready, show recorded/pending and Triage unavailable, with no fixture destination represented as live.                                                                                                                                                                           |
| UI/action files                      | Publish owns `members-*`, dialogs, export route, `Product.Outreach.members.*`; Enrichment owns `features/outreach/enrichment-actions.ts`, enrichment Settings and Crust copy; Sending owns `sending-*`, controls and `Product.Outreach.sending.*`. Publish's batch summary imports the Enrichment action.                                                                                                                  |
| Shared test/projection assets        | `outreach-fixture.ts` at 2/4/9 in sequence; seed at 2; Prisma and relevant catalogue/classification files with each migration. Existing A2/A3/A4 event ownership is untouched.                                                                                                                                                                                                                                             |

Day authorization is renewed from release/reconciliation for locally launched
campaigns with outstanding follow-ups even when no new member is eligible or
new-lead headroom is zero. Sending 12’s reconciliation checks expiry and drift
and requests renewal through 9’s existing control owner.
Launch, mailbox join, daily opening, Resume and Resume sends use the same ordered
inactive → configure total allowance/window → verify → in-window activate path.
No separate event, worker, migration or provider-control owner is introduced.
Member reply/suppression holds retain enrollment scope; Company/Role lifecycle
and mailbox-health holds retain campaign scope. Unconfirmed stop liability gates
activation until safety is established. See [Sending §3.2](../sending/architecture.md).

## 3. Shared lock order and proof boundary

This is the contract for **new/replaced Outreach commands**, not a claim that
every existing repository writer obeys it. Untouched suppression revocation is
not claimed to follow this hierarchy; relaxing suppression may produce a
conservative stale refusal during a concurrent read. Acquire only needed ranks, strongest
needed mode first, with no later upgrade or acquisition of an earlier rank:

1. Active Member `FOR SHARE` for Member commands.
2. Company rows, UUID order: `FOR SHARE` for Publish/export/enrichment/release;
   `FOR NO KEY UPDATE` immediately for new/replaced suppression add/reactivation
   and triggered-cascade writers. The existing Company
   row is the contact-safety guard; no extra mutex table is introduced.
3. Role → Role Brain → campaign → provider campaigns/control requests → publication batch. Read operands use `SHARE`;
   writers take `NO KEY UPDATE` as needed from the outset. Publish holds Brain
   approval stable and serializes campaign replay before checking exact-current
   review and eligibility. Enrichment respects a valid Publish without demanding
   a newly approved Brain/tick later; current lifecycle still gates admission.
4. Global `app.people`, UUID order, `FOR NO KEY UPDATE`.
5. Safety subjects → sending domains → sending inboxes → mailbox ledger →
   candidacies → contact methods → memberships → enrichment work items →
   enrichment call gate → global Crust provider connection → enrichment attempts → provider-effect idempotency
   rows → enrollments → executions → conversations → messages → replies →
   delivery rows. Append-only audit/outbox last.

Within each table use UUID order, except safety subjects use
`(company_id, subject_kind, subject_key)` and mailbox ledger uses
`(sending_inbox_id, ledger_day)`. Pre-reads discover IDs; re-read authoritative
ownership, lifecycle, suppression, selection and current-generation predicates
after locks. Gate-only cleanup never later takes ancestors. New Sending control,
reservation and observation writers must place their related row acquisitions
consistently around these ranks and include implicit/trigger locks in the
implementation trace; naming a queue is not a lock-graph proof.

**Engineering clarification — 2026-09-07 (M4/M5).** Admission takes work →
global call gate → global Crust provider connection → attempt/effect, retaining
the connection through admission and evaluating proof freshness after acquiring
it. M5 takes only that connection and then append-only audit; it never acquires
the gate, batch, Person or other ancestors afterward. Billing-key presence and
revocation cannot commit between the admission proof read and its attempt.

Cross-Company invalidation takes Person → contact methods → affected memberships
→ bounce-application receipt, then audit, and **never** subsequently Company, Role, Brain, campaign or mailbox. All contact
selection/upsert/invalidation writers participate in that Person guard. Sending
observations prelock parent, mailbox/ledger/candidacy/member rows before the
enrollment, including message identity-freeze trigger effects. Cross-Role reply
propagation either locks all needed campaigns before Person, or writes descendant
control intents handled in a separate transaction; it never discovers another
campaign lock while holding Person.

Checked Brain edit/approval → campaign drafting and Role archive trigger →
campaign directions are compatible with this order. Owner A's future lifecycle
commands must adopt Company → Role; future identifier writers must adopt shared
normalization/Person protection. Full trigger tracing and real two-session tests
remain implementation acceptance work. PostgreSQL's documented lock conflicts and
[consistent acquisition guidance](https://www.postgresql.org/docs/current/explicit-locking.html)
support the protocol, not an unexecuted proof that all future paths are safe.
No SQL lock is held across a provider request; an in-flight external request
remains a durable liability until reconciled or compensated.

## 4. One Members snapshot, independently unavailable facets

Publish's database adapter owns one short **REPEATABLE READ READ ONLY**
transaction and supplies its query executor to every protected base, batch,
Enrichment and Sending read. Reads run sequentially on that same connection;
facet adapters must not open another connection. Protected reads must be
compatible with read-only execution. Each independently fallible read has a
SAVEPOINT: roll back its failure before another query, so an unavailable optional
facet cannot abort a valid base result. This is database-backed snapshot
coordination, not parallel reads assembled as though they share a snapshot.

A summary envelope exists independently of page rows, including an empty or
out-of-range page. Base counts and batch totals reconcile within this snapshot;
unavailable detail is neither inferred nor counted twice. No new membership
revision token is added. The per-Role unmatched count comes from Sending's
separate summary payload, not a first member row. Archived Role reads remain
authorized, while mutation/lifecycle gates refuse new work. The canonical
read/assembly contract is [Publish §3.5](../publish/architecture.md).

The [Members ordering clarification](./member-ordering.md), dated 2026-09-07,
assigns the existing base-reader replacement chain M2 → M6 → M7, with M13
preserving its composed contract. It keeps signed severity/name ordering in SQL
before pagination, using only facts available at each migration. Ownership,
actor/scope checks and the single snapshot remain unchanged; PUB-09/PUB-11 do
not re-sort a page or load the whole campaign into application memory.

## 5. Durable handoffs and retries

Publish writes a committed batch, memberships, pipeline events and one generic
`provena/publication.enrich.requested.v1` outbox row atomically. Generation 0 binds
to that canonical outbox UUID; it never trusts an event as proof of an uncommitted
batch. Enrichment 4 backfills/lazily binds generation 0 from the exact canonical
outbox evidence under the batch lock; unchanged Publish 2 never writes columns
owned by 4. Its recovery scans due committed batches even when no work was ever
registered, then registers generation-bound work and performs bounded parent and
child re-drive. Missing canonical intent is unavailable, not fabricated work.
Batch recovery count/deadline and parent/child delivery ordinals belong to 4;
`campaign-member.enrich.requested.v1` remains an **Inngest-only** `step.sendEvent`
event with runtime schema, IDs-only values and canary coverage, not another
outbox lane. Dispatch acceptance without a processing claim is recoverable work,
not proof a parent or child ran. Intentional re-drive advances a durable delivery
ordinal used in both transport event id and `step.sendEvent` step id; ordinary
transport retries reuse it. The canonical outbox UUID remains unchanged in the
strict non-null publication envelope. Generation/claim fencing prevents double
spend even when different delivery ordinals both arrive.

Enrichment owns factual `workState`, generation/current request and
`retryEligibility = {kind: allowed|after|unavailable, expectedGeneration,
reasonCode, retryAfter}`. The action posts batch id, exact generation and a fresh
idempotency key; replay resolves **before** clearing a halt. Retry advances only
when all still-pending work is failed/held and no current admitted attempt/owner
awaits business settlement. Otherwise the facet and command report
`batch_in_progress`/`recovering`. Halts atomically hold unstarted siblings;
ordinary unhalted siblings finish first. Terminalized/fenced historical ambiguity
retains cost evidence and budgets without permanently preventing Member Retry.
A successful retry pins its failed/held subset, advances once and appends the same batch event with key
`publication.enrich.requested.v1:<batch>:retry:<idempotency_key>`. Registration never
enlarges that subset. Rolling budgets
and ambiguity counts cannot be reset by duplicate delivery. Two bounded missing-
parent or child re-drives can lead to visible `dispatch_failed`; ordinary fifteen-minute
slowness remains informational without a Retry button. Role/Company holds require
explicit eligible Retry after reactivation; no probe silently resumes them.

Sending 12 similarly persists the reply and pending classification handoff in the
same transaction as its IDs-only `reply.classify` outbox request. Inngest
publication never acknowledges Triage processing. Triage's eventual consumer and
backfill must acknowledge the exact handoff; missing capability is visible until
then. The registered `provena/enrollment.stop.requested.v1` and
`provena/enrollment.resume.requested.v1` intents share `stop-enrollment-v1` and
use **control-transition UUIDs**, enabling repeated
stop → resume → stop on one enrollment; they do not reuse one lifetime effect.

## 6. Build waves and release dependencies

| Wave            | Target work; dependencies remain the migration table                                                                                                                                          |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0, no migration | Pure schemas/renderers/normalizer vectors, injected provider adapters and fakes, facet models, control/replay models and synthetic accounting counterexamples. No provider readiness claimed. |
| 1               | Publish 1→2→3; Enrichment 4→5→7 after1/2; Publish 6 after2 alone. Members base and independently unavailable facets precede provider execution.                                               |
| 2               | Sending 8→9→10 after Publish 3; Enrichment workers/recovery complete4/7's handoff. Sending implements the approved campaign-cap direction; activation still requires provider proof.          |
| 3               | Sending 11→12→13: Company cascade and repeated controls, observations/recovery, then full controls/reads. Triage remains a separately owned dependency.                                       |

Publish action exposure still waits for the registered enrichment consumer;
Crust entitlement/required response evidence and an authorized live validation
remain external gates. Campaign-sequences owns the diff-before-resume change;
Owner A owns archive intent/lifecycle adoption. These precede their integrating
Sending demonstrations.

The [review ledger's remaining gates](./architecture-due-diligence.md#remaining-decisions-and-gates)
are stronger than routine pilot setup: proof of the selected S2 campaign-cap and window controls,
complaint-source capability, exact outbound-history attribution and absent Triage
consumer/UI cannot be certified by a webhook test, a closed-window run or explicit
send authorization alone. The campaign-limit backstop is the owner-approved planning direction;
architecture acceptance and delivery tickets do not prove its provider behavior.
The execution plan preserves the 13-row order and records remaining gates.

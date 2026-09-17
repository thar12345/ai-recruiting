# Provena OS Inngest and Integration Contracts

**Status:** Neutral workflow runtime, the B-owned generic dispatcher, capability-specific A2/A3/A4 dispatchers, and the exact A5 sourcing dispatcher are implemented or registered at their documented boundary. The A5 lane now owns bounded Search/safe surfacing, Candidate scoring/delivery/recovery, Candidate imports, Strategy expansion, and exact pre-run feedback review. Professional Search and import lookup remain unavailable in production before A5-14/A5-15; A5 scoring, expansion, and feedback review each require an independently default-off gate plus an active prompt. These changes made no provider call. Remaining provider activation, webhook inbox, Slack, and outreach-send contracts below are still targets.<br>
**Last updated:** September 16, 2026<br>
**Decisions:** [Slack topology](./adr/0004-slack-connect-topology.md), [outbox dispatch](./adr/0005-transactional-outbox-dispatch.md), and [bounded web document extraction](./adr/0007-bounded-web-document-extraction.md)

`reconcile-sending-v1` is registered on its five-minute/event schedule with its
durable cursor store and all three inbound, outbound and attribution provider
processors composed together when the Instantly key is configured. Concrete
bounded mail-page, outbound-attribution and read-only subscription processors
are wired into the canonical route. Its separate
database-only step recovers due pending Triage handoffs through SND-14's durable
generation contract. Before that step it scans at most 25 durable enrollment
Stop/Resume liabilities inside the shared run budget, isolating a failed
candidate so later rows and history can still run. The former standalone recovery worker has been removed; the
five-minute reconciler is the sole scheduled owner. It also performs bounded
mapped-campaign drift/absence reads and provider-wide suppressed-lead discovery:
confirmed limit/window drift blocks release and appends Pause work, definite
absence holds instead of recreating, and an active suppressed lead receives a
fresh fenced Stop. With no Instantly key all provider ports remain unavailable
and it claims no history work.

Before each inbound, outbound or attribution page, the worker calls
`private.admit_sending_history_email_read` with the exact cursor claim. A
separate connection-scoped cursor retains at most twenty admission timestamps
in a rolling sixty-second window. PostgreSQL rechecks the lease and wall clock
after the shared-row lock; a refused admission makes no provider call and
preserves the scan. Reservations are not refunded after crashes. Provider
cooldowns apply across all three resources and are rechecked at admission.
Numeric and HTTP-date Retry-After values remain provider guidance; missing or
invalid guidance uses a local sixty-second fallback. This bounds admission
across runs, not network arrival time or other clients using the same provider
account. Revision `20260916140000` requires a coordinated runtime upgrade to
prevent an older worker from bypassing the new admission command.

The same reconciler performs database-only final-send completion recovery in a
bounded batch of one hundred, even when the provider port is unavailable.
Completion requires confirmed, applied and attributed evidence for every exact
immutable step, an active enrollment without holds or a recorded reply, and an
eligible membership. Both lifecycle rows settle together at the actual final
send time. Reply processing supersedes an undispatched Resume; a possibly
dispatched Resume must reconcile and append a compensating Stop without clearing
reply or independent holds. Paid domain/mailbox order timeouts, server errors and
malformed success responses retain ambiguous intent for existing order readback
rather than certifying rejection and risking a duplicate purchase.

Outbound history commits stable resource evidence through a protected send
recovery command, under the reply writer's canonical ancestor lock order.
Historical ownership is revalidated after locking. Missing callbacks can thus
update first-contact and actual-day accounting; attribution still requires
the existing whole-page ambiguity guard and exact historical copy. A nearby
already-counted ID-less webhook leaves history unresolved until attribution,
and an ambiguous late ID-less callback near a counted poll remains pending.
Different stable resource IDs are not collapsed by time proximity. Exact-step
bounce-before-send creates its outbound message before recording the bounce;
a later send adopts that row without clearing the bounce or safety invalidation.

This document constrains future feature implementations. The separate workflow
deployable, signed registry, local Inngest tooling, PII-free canary, generic
outbox dispatcher, A2 Role Brain paths, A3 Company Brain generation path, and
A4 Strategy generation and confirmation-only agent orchestration are checked.
Inline Company creation owns its request envelope and pending intent; only the
separate A3 dispatcher can claim and consume it. A4 generation and agent intent
are reachable through protected database, application, and web actions; the
post-commit wake is best-effort and the committed outbox row remains
authoritative. Direct review and proposal resolution add no durable workflow
intent. Role-sending setup and add-mailbox own their request envelopes and
pending intent; the generic dispatcher publishes them and
`provision-role-sending-v1` consumes them. Every other named business
event/function remains owned by the feature that introduces its database state
and user behavior.

A5-01 freezes the sourcing event names and initial function concurrency. A5-02
reuses `reconcile-provider-v1`, its existing schedule and `CRUSTDATA_API_KEY` to
observe the configured account's Search, Profile and Contact capabilities in
one leased probe. A5-05 atomically creates the exact Run, job and IDs-only
execute intent, and its dedicated A5 dispatcher is disjoint from every earlier
lane. A5-06 registers `execute-sourcing-run-v1`: it reloads the frozen request,
reserves and commits the Search attempt before one bounded transport call,
atomically retains normalized response, billing, effect and permit evidence,
then ingests the durable receipt in chunks of at most 50. Crash recovery re-enters
database admission and never treats transport retry as permission to buy again.
Production Professional Search selection remains explicitly unavailable until
A5-14/A5-15; tests inject fakes and no provider was called by A5-06.

A5-07 extends the executor only after the durable receipt is complete. It
advances persisted profile references through bounded safety transactions,
records immutable eligible/excluded results and exact contact proofs, and
atomically opens a net-new Candidacy, its first state event and one pinned
evaluation work intent. Identity conflicts that cannot select one Person stay
as immutable receipt/quarantine evidence and appear only through the protected
non-reviewable projection. No profile, message or suppression payload crosses
an Inngest step.
The worker-only admission read rechecks current suppression before future paid
scoring. A proof-bound Member override can continue only the latest completed
Run under its remaining server-priced scoring allowance; it cannot grant a
Search retry, bypass suppression or emit evaluation work outside the database
transaction.

A5-08 implements the provider-neutral operation for one exact evaluation work
item without registering an Inngest consumer. Database admission pins the
immutable professional snapshot, complete non-hard Criteria, prompt/schema,
`gpt-5.6-terra` model settings, scoring/threshold versions and July 30, 2026
rate policy. It reserves the server-priced maximum before a durable `calling`
transition. The application builds a name/contact/photo-free 64,000-byte
envelope, invokes the injected scorer at most once, validates every criterion
and source-field reference, computes score/tier/coverage in fixed-point code,
and settles immutable criterion evidence, AI usage/effect and the current
Candidate projection together. Unknown usage/cost remains unknown rather than
zero. Suppression arriving during the call may retain usage/evaluation evidence
but cannot create a reviewable projection. The reviewed prompt is inactive and
`A5_CANDIDATE_SCORING_AI_ENABLED` defaults off; tests inject responses, and no
provider or Crust endpoint is called by this slice.

Scoring prompt V2 explicitly teaches the existing evidence contract: unknown
findings cite unavailable or truncated fields with null values, not-applicable
findings cite no fields, and reasons name their exact criterion and acknowledge
limited evidence. Migration `20260910201641` seeds it and its checksum-pinned
cost policy inactive, preserving the V1 model, limits, schema and rates. Policy
content remains immutable; activation and retirement may each happen once.
Existing work keeps its original prompt and cost pins.
After schema parsing, the production scorer appends `; limited evidence.` to
the reason when a positive criterion is unknown and the model omitted the
required evidence caveat. This application-owned qualification preserves every
finding, citation and substantive word; it cannot exceed the sentence budget.
The same domain and database validators still check all evidence and reasons
before an evaluation is accepted.

A5-09 registers the strict `provena/sourcing-result.evaluate.requested.v1`
child event and the evaluator at four total/two per Role with five transport
retries. The parent reads durable work in pages of at most fifty, reserves a
database delivery ordinal before using it in the SDK event/step identity, and
acknowledges only after handoff. The child returns identifiers and closed state
only; its sensitive step re-enters the A5-08 admission fence, so a duplicate,
retry or lost acknowledgement cannot buy another model call. Each child path
reconciles its Run after a controlled settlement or failure.

An acknowledged, not-yet-claimed delivery receives a frozen queue allowance:
the cohort's registered work count divided by the two Role slots, rounded up,
times the stored claim lease, plus the normal recovery interval. This prevents
the watchdog from replacing healthy queued deliveries while earlier candidates
are scoring. A replay cannot extend the allowance. Unacknowledged handoffs keep
the short recovery interval, and admitted calls keep their exact claim lease.

`recover-a5-sourcing-v1` runs every two minutes with concurrency one. Each pass
examines at most one hundred Run/work rows and resumes only persisted receipt,
surface, unacknowledged-delivery, expired-claim and reconciliation evidence.
It cannot create business intent or authorize Search/model replacement. Run
reconciliation derives complete counters from durable rows and appends an
immutable completion revision with its checksum and coverage. Protected reads
keep that historical completion separate from current suppression-filtered
reviewability. Exact-state, explicitly confirmed Retry missing, Close with
failures and Cancel commands preserve accepted work; Retry adds the immutable
server-priced ceiling at most once per Run/result lifetime, Close records
`partial_results_retained`, and terminal Runs cannot be reopened by late work.
A5-11 adds `execute-candidate-import-v1` to the same lane. It consumes an exact
committed import generation, keeps row/private lookup material inside one
sensitive step, surfaces accepted profile references through the same safety
path, and hands off existing evaluation work. Production name-and-Company and
URL adapters remain unavailable pending their distinct A5-15 proof.

A5-12 registers `provena/strategy-expansion.generate.requested.v1`,
`generate-strategy-expansion-v1`, and its derived failure handler. The protected request creates an event only
for the latest fully scored, evidence-sufficient Crust completion with fewer
than twenty historically qualified Tier 1/2 results; imports and sparse/no
eligible evidence produce no AI work. The event carries the proposal and normal
envelope identities only. A four-minute claim reloads the exact completion,
approved schema-v2 Strategy, Role Brain, Company Brain, prompt and aggregate
counts inside the sensitive step. The adapter returns a complete after-state,
actual changed Filters/Criteria, source references drawn only from the supplied
Strategy items, Brain stable keys and aggregate field names, and bounded visible
warnings; the application and database validate it before settlement. The function has
five SDK retries and concurrency two total/one per Role. An active claim makes a
delivery retry without a second provider call; an expired claim whose AI run is
already processing fails closed as `provider_call_ambiguous`. The exact
run-fenced failure handler records `workflow_retries_exhausted` instead of
leaving the proposal generating indefinitely.

Production composition selects the OpenAI expansion adapter only when
`A5_STRATEGY_EXPANSION_AI_ENABLED=1` and `OPENAI_API_KEY` are both present. The
version-1 `strategy_expansion` prompt remains inactive, so the checked default
cannot create intent that reaches the provider. The adapter uses one foreground
Responses request per admitted invocation, `gpt-5-mini` from the pinned prompt,
strict Structured Outputs, `reasoning.effort: low`, no tools, `store: false`,
the output ceiling and deadline the run's pinned purpose policy returns (4,000
tokens and 30 seconds under the v1 policy; 16,000 tokens and 150 seconds under
the PRO-195 invocation policy of the compact v6 prompt), and no SDK retry. The
claim refuses a lease that cannot outlive that deadline plus a minute, and the
worker settles unreviewed limits as `configuration_unavailable` before any call.
Proposal
confirmation/rejection is synchronous PostgreSQL work: no Inngest event starts a
new Run or applies a Strategy automatically.

A5-13 registers `provena/strategy-feedback-review.generate.requested.v1`,
`generate-strategy-feedback-review-v1`, and its derived failure handler in the
same disjoint A5 lane. A protected request first freezes the exact prior Crust
Run/completion, approved Strategy/Brains, cutoff, and latest at most fifty
eligible Feedback Event IDs. Zero inputs settle locally as a pending no-change
review and create no event. For nonempty input, the IDs-only envelope carries
only the review and standard aggregate/correlation identifiers. A four-minute
claim reloads the exact private feedback text and Strategy inside one sensitive
step; no private input or provider detail crosses its result. The function has
five SDK retries and concurrency two total/one per Role. Live claims retry
admission without a second model call, expired ambiguous work fails closed, and
the run-fenced failure handler records `workflow_retries_exhausted`.

Production composition selects the strict Responses adapter only when
`A5_STRATEGY_FEEDBACK_REVIEW_AI_ENABLED=1` and `OPENAI_API_KEY` are both
present. Its version-1 prompt remains inactive by default. One admitted call is
foreground, tool-free, `store: false`, capped and timed out by its pinned purpose
policy (4,000 output tokens and 30 seconds under v1; 16,000 tokens and 150
seconds for the compact v6 prompt) and uses no SDK retry. The application/database validate exact
feedback citations, a complete compiler-ready after-state, actual changed
blocks, and required firm-constraint acknowledgement warnings. Accept/reject
remains synchronous protected PostgreSQL work and neither action starts a Run.

A5-19 employer facts run inside `execute-sourcing-run-v1` only when
`A5_EMPLOYER_FACTS_ENABLED=1` and `CRUSTDATA_API_KEY` select the Crust
adapter; otherwise the function registers no employer-facts step. After
evaluation fan-out and reconciliation, `register-employer-fact-requests`
records the Run's ranked employers (at most 200, 30-day cache as
`skipped_cached`), then each `resolve-employer-facts-{n}` step admits exactly
one fenced company call: a Company Search for at most fifteen exact provider
company IDs, then at most fifteen single-company Company Enrich calls for
top-ranked employers still missing funding or acquisition facts. Admission
requires the tier's `employerFactsAdmissionV1` company-endpoint proof, which the
shared capability probe records from its free account inventory; the person
Search proof never admits a company call. It commits `calling` before HTTP on
the shared `company` endpoint permit and Crust
token gate, reserves against the Run's pinned 36,000 milli-credit ceiling, and
turns an expired possible dispatch into terminal `unknown`; transport retries
never re-dispatch. Waits use `wait-employer-facts-{n}` sleeps between steps.
Only counts and closed codes cross step boundaries.

The resolution bounds consecutive waits, not all waits: eight waits with no
settled call between them defer it, and a settled call resets that count and
the shared backoff floors, so Company Enrich spacing at 15 rpm (one short wait
per call) runs to completion. At most 96 iterations, 36 settled calls and 1,200
seconds of sleep bound the whole resolution. A deferred resolution leaves its
requests pending and the executor continues. `recover-sourcing-employer-facts-v1`
(cron every five minutes, concurrency 1, eight retries) calls worker-only
`private.recover_sourcing_employer_facts` for at most three Runs that have
pending or calling requests for their current generation and are idle: no
employer-facts attempt in five minutes, no live `calling` lease and no request
update in two minutes. Under the admission lock order the scan turns expired
`calling` attempts into terminal `unknown` and fails pending requests with no
progress for thirty minutes as `employer_facts_stalled`. For each returned Run
with pending requests the worker runs the same steps under a
`recover-employer-facts-r{i}-` prefix: registration replays and each call
re-enters ordinary admission, which keeps the paid-call fence and the Run's
pinned 36,000 milli-credit ceiling. It then computes signals and offers the
automatic enrichment request. Without the gate and key the cron does nothing.

### A5-18 signal probe

Open-to-work (`professional_network.open_to_cards` contains `CAREER_INTEREST`)
and recently-changed-jobs are Search filters the account never returns as
fields. `resolvePersistedSourcingSignalProbes` runs inside
`execute-sourcing-run-v1` only when `A5_SIGNAL_PROBE_ENABLED=1` and
`CRUSTDATA_API_KEY` select `createCrustSignalProbe`; otherwise it registers no
step. `register-sourcing-signal-probes` freezes, per flag, ascending chunks of at
most one hundred provider person identities from eligible, currently
unsuppressed results (at most five chunks per flag). Each
`resolve-sourcing-signal-probes-{n}` step admits exactly one fenced Search whose
closed request is `crustdata_person_id in [chunk]` beside one flag condition,
`fields: ["crustdata_person_id"]`, `limit` equal to the chunk size and provider
identity order. Admission commits `calling` before HTTP on the shared `search`
endpoint permit and Crust token gate with work kind `signal_probe`, reserves 30
milli-credits per identity against the Run's pinned 30,000 milli-credit
ceiling, and turns an expired possible dispatch into terminal `unknown`.
Settlement keeps only returned identities that were requested; any other
identity fails the response as malformed. Waits use
`wait-sourcing-signal-probes-{n}` sleeps between steps, and only counts and
closed codes cross step boundaries. The `in` operator with more than five
identities and the per-match billing are not yet proven against the account.

A company-first route resolves its company cohort in `execute-sourcing-run-v1` before the first person Search of any route (PRO-203), in its own `resolve-company-cohort-r{n}` step (and `-{cycle}` retries after `wait-for-company-cohort-r{n}-{cycle}` sleeps). A resolved cohort's narrowed person request is then counted in `probe-company-cohort-person-pool-r{n}` (and `-{wait}` retries after `wait-for-company-cohort-person-pool-r{n}-{wait}` sleeps): `private.admit_company_cohort_person_probe` commits a 30 milli-credit `strategy_probe` attempt on the Search permit within the Run's pinned probe ceiling, the pool-probe adapter sends one `limit: 1` count and `private.settle_strategy_pool_probe` settles it. Once every cohort route has resolved or been refused, `allocate-sourcing-run-routes` freezes the Run generation's route limits through `private.allocate_sourcing_run_routes`; the route loop then skips a released route and reserves every other route at its allocated limit. `private.admit_company_cohort_call` commits a `company_cohort` attempt on the `company` endpoint permit before HTTP, `resolveCompanyCohort` makes at most one `createCrustCompanyCohortSearch` call with the frozen request whose hash it rechecks, and `private.settle_company_cohort_call` freezes the cohort row and the exact person request. An expired `calling` attempt settles as `unknown` and is never re-sent. The adapter is selected only when `A5_COMPANY_COHORT_ROUTE_ENABLED=1` and `CRUSTDATA_API_KEY` are both present; otherwise `refuse-company-cohort-r{n}` records `capability_disabled` without a provider call, and a missing company proof records `capability_unavailable`. Only identifiers, counts and closed outcomes cross these step boundaries.

### A5-21 Stage-2 Person Enrich

`enrich-sourcing-top-k-v1` consumes `provena/sourcing-run.enrich.requested.v1`,
which the A5 dispatcher publishes from the automatic outbox row or from the row
`private.request_candidate_enrichment` appends for one Member request (its
`causationId` is the authorization). The automatic row requires a completed Crust
Run whose eligible, unsuppressed results all carry receptivity signal evaluations.
`execute-sourcing-run-v1` offers it through the worker-only
`private.request_sourcing_run_enrichment` in `request-sourcing-run-enrichment`,
after the signal steps and outside the route loop, and reconciliation offers it
again when scoring completes; both hold the Company, Role and Run locks, so the
later of the two appends it once.
Concurrency is two total and one per Role, with five retries.
`register-sourcing-enrichment-work` freezes the policy-pinned top K for an
automatic request. Each `enrich-sourcing-profile-{chunk}-{call}` step, in chunks
of fifteen separated by `pace-sourcing-enrichment-chunk-{n}` sleeps, admits
exactly one Person Enrich call as work kind `enrichment` on the `profile`
endpoint permit and Crust token gate, commits `calling` before HTTP, calls the
adapter at most once and settles the exact attempt. A rate wait or busy endpoint
permit reserves nothing: the worker sleeps outside the step in
`wait-sourcing-enrichment-{chunk}-{call}-{n}` with the shared Crust admission
backoff and re-enters the same admission, at most eight times per call, as
Search pacing does; an exhausted budget defers the Run to recovery rather than
ending it. An expired
possible dispatch becomes terminal `unknown` and is never re-sent. The LinkedIn
URL and the enriched profile stay inside the sensitive step, and only counts and
closed codes cross it. After the calls the worker hands pending stage-2 scoring
work to `evaluate-sourcing-result-v1` through the existing delivery page and
reconciles the Run. Without `A5_PERSON_ENRICH_ENABLED=1` and `CRUSTDATA_API_KEY`
it only marks pending work `skipped_disabled`. `recover-sourcing-enrichment-v1`
runs every five minutes, expires stale calls under the admission lock order and
re-sends at most 25 Runs' own IDs-only requests under a ten-minute bucketed event
identity; it never admits or dispatches a call.

### A5-18 receptivity signals

`execute-sourcing-run-v1` computes receptivity signals in its own
`compute-candidate-signals-{n}` steps after evaluation fan-out, reconciliation,
and any gated employer-facts and signal-probe steps have returned, because an
evaluation is immutable per result and policy. Each step runs
`computeCandidateSignalsChunk`: worker-only
`private.load_candidate_signal_inputs` reads at most fifty eligible, currently
unsuppressed results without an evaluation under the active policy (ordered by
result ID with a durable cursor), the domain computes the flags, score and
coverage, and `private.settle_candidate_signal_evaluations` recomputes score and
coverage and inserts idempotently. At most eleven chunks run; a cursor that does
not advance fails the step. An unavailable read or settlement throws for SDK
retry, while `stale`, `inactive`, `not_found`, `policy_unavailable` and
`invalid_input` end signal computation for that execution without failing the
Run. Employer-fact inputs are requested only when the employer-facts runtime is
composed. While any requested employer fact of the Run generation is `pending`
or `calling`, the read refuses as `employer_facts_pending`: signal computation
stops without settling anything, the executor skips
`request-sourcing-run-enrichment`, and `recover-sourcing-employer-facts-v1`
computes the signals and offers that request once the facts settle. Signals are
therefore computed once, from settled facts, and never recomputed. Steps return only counts, outcomes and a result-ID cursor; no profile,
fact or flag crosses a step boundary, and no provider is called.

### A5-23 ranked routes

A ranked route runs through the same per-route reserve, mark-calling, settle and
ingest steps as a filtered route; only its frozen request differs:
`{fields, filters, limit, mode: "exact", search: {mode: "hybrid", query}}` with
the professional projection plus `fit`, no sorts and a limit of at most 100. The
Crust Search adapter refuses that request before dispatch as
`provider_not_configured` unless workflows-only `A5_RANKED_ROUTE_ENABLED=1`
selected it, so an ungated ranked route settles as a non-dispatched refusal
beside its filtered siblings. Settlement keeps the provider's closed `fit` tier
beside each accepted row as `retrievalFit`; it crosses only into the durable
receipt, never a step result or the professional snapshot.

`ingest-company-events-v1` is a weekly cron (`41 6 * * 1`, concurrency one,
three retries). It is inert unless `A5_COMPANY_EVENTS_FEED_ENABLED=1` and an
HTTPS `A5_COMPANY_EVENTS_FEED_URL` are configured. One step performs a bounded
GET (2 MiB, 30 seconds, no redirects or credentials), skips invalid rows,
and inserts attributed layoffs.fyi rows in idempotent 500-row chunks through
worker-only `private.ingest_company_events`; the CSV never crosses a step
boundary. No test or checked default performs a network read.

`provena/role-sending.setup.requested.v1` and
`provena/role-sending.mailbox.requested.v1` are consumed with eight retries and
four-total/one-per-Role concurrency. The provisioner loads the order intent
through worker-only functions and refuses a mailbox count outside the ceiling
or a blank name before any provider call. It orders the Google done-for-you
domain and its mailboxes, or one extra mailbox, through the
`instantly_dfy_order` and `instantly_extra_accounts_order` provider effects
keyed on the outbox event. A redispatch therefore replays rather than reorders,
and a lost response is reconciled against the provider's order list. An accepted
order writes `provisioning` with its `dfy_domain` mapping; a terminal rejection
writes a closed-list `failure_code`; a retryable response waits sixty seconds
and becomes `provider_unavailable` after the retry budget; an ambiguous order
keeps its claim and raises an operator task. Without `INSTANTLY_API_KEY`, the
order fails closed as `provider_not_configured`. Both the provisioner and
reconciler fence provider calls with the worker-only provider-effect store over
`app.idempotency_records` (`private.claim_provider_effect`,
`complete_provider_effect`, `fail_provider_effect`,
`mark_provider_effect_ambiguous`, and `release_provider_effect`), which the
worker database handle binds to `ProviderIdempotencyPort`.

This document defines the durable-work and external-provider boundary. Inngest coordinates retries and waits; Supabase PostgreSQL remains the canonical source of truth.

## Runtime layout

```text
apps/workflows/src/
├── app/api/health/route.ts
├── app/api/ready/route.ts
├── app/api/inngest/route.ts
├── app/api/internal/sending-orders/route.ts
├── lib/
│   ├── bearer-token.ts
│   ├── enrichment-member-provider.ts
│   ├── candidate-import-lookup.ts
│   ├── sending-infrastructure.ts
│   ├── sourcing-professional-search.ts
│   ├── strategy-expansion-ai.ts
│   └── strategy-ai.ts
└── inngest/
    ├── a2-outbox-dispatcher.ts
    ├── a4-strategy-outbox-dispatcher.ts
    ├── a5-sourcing-outbox-dispatcher.ts
    ├── client.ts
    ├── enrich-campaign-member.ts
    ├── enrich-publication.ts
    ├── enrichment-delivery.ts
    ├── enrichment-recovery.ts
    ├── enrichment-connection-probe.ts
    ├── a5-sourcing-recovery.ts
    ├── evaluate-sourcing-result.ts
    ├── execute-candidate-import.ts
    ├── execute-sourcing-run.ts
    ├── generate-strategy-expansion.ts
    ├── generate-role-brain-diff.ts
    ├── generate-role-brain.ts
    ├── generate-strategy.ts
    ├── respond-to-strategy-message.ts
    ├── company-brain-outbox-dispatcher.ts
    ├── generate-company-brain.ts
    ├── infrastructure-canary.ts
    ├── outbox-dispatcher.ts
    ├── outbox-publisher.ts
    ├── provision-role-sending.ts
    ├── reconcile-provider.ts
    ├── reconcile-sending.ts
    └── refresh-company-brains.ts
```

`apps/workflows/src/app/api/inngest/route.ts` uses the Node.js runtime and exposes
`GET`, `POST`, and `PUT`. Each request validates the complete workflow runtime,
constructs the Inngest client, and delegates to `serve({ client, functions })`.
The 45 registered functions contain the triggerless PII-free canary, the
mutually exclusive generic, A2, A3, A4, and A5 dispatchers, the grounded Role Brain
generator and weekly-diff generator, the Company Brain generator, the fenced
Strategy generator and Strategy agent, `draft-campaign-copy-v1`,
`enrich-campaign-member-v1`, their SDK-registered failure handlers,
`enrich-publication-v1` without a failure handler, the bounded sourcing executor,
the sourcing-result evaluator, candidate-import, Strategy-expansion and
Strategy-feedback-review workers,
and bounded sourcing recovery,
the Company Brain refresh scheduler,
the merged inactive-campaign launch and ready-mailbox join workers, the release,
enrollment-control, webhook-processing and redaction workers,
`reconcile-provider-v1`, the complete registered `reconcile-sending-v1`,
`provision-role-sending-v1`, and
`execute-provider-command-v1` and `renew-sending-days-v1` Sending workers. Their
SND-07 runner uses worker-only database doors and the reviewed Instantly
campaign adapter; missing provider configuration fails closed. Each provider
effect still requires its exact durable transition, current generation and
current-day authorization. Launch and Join emit their provider-command event
only after inactive creation; Pause, Resume and Resume-sends emit it with their
transition, with one idempotent event per transition. Renewal opens the
inbox-owned day ledger from one authoritative database timestamp and rotates
discovery through its own `sending_day_renewal` integration cursor, leaving
provider-observation freshness untouched. Pre-call and
post-call checks fence generation, lifecycle, review, holds, connection and the
exact policy window; stale or ambiguous evidence cannot project activation.
SND-20A supplies durable, default-empty capability-evidence, authorization and
revocation ledgers. Its worker-only current-authority read is content-free and
binds the exact provider connection/account, workspace and provider-credential
digest to recorded evidence. SND-20B adds append-only worker-only admission
before provider-mutating Campaign activation, leads add/enrollment and
individual lead Resume. The workflows composition derives the credential
SHA-256 digest from its loaded provider credential; the raw credential is not
persisted or carried through an event or job input. The database transaction
binds the exact current authority generation and unexpired evidence to the live
provider account connection, workspace and digest and fences the exact claimed
control owner and exact claimed provider effect. Campaign
create/update/configure, Pause/Stop, reads and reconciliation remain ungated.
Default composition supplies the unavailable admission port and fails closed
before any of the three provider mutations.
An exact definite retry revalidates the current control-owner and provider-
effect claim fences, then replays the same immutable admission without creating
new permission. Revocation blocks never-admitted effects; an ambiguous effect
continues through readback rather than requesting another admission.
A typed leads-add `not_dispatched` response takes a different, terminal path:
the exact control, effect, batch and untouched enrollments settle together, the
original ledger-day debit remains spent, and future obligations disappear.
Only a still-eligible membership on a strictly later authorized day may create
one lineage-linked successor batch. Its new batch UUID produces a new control,
provider-effect key and fresh SND-20B admission decision; the failed predecessor
is never reopened. A suppression winner remains blocked and its ordered Stop
must settle before later add work can pass the provider-control lane.
A prior-day active readback proves neither unattended expiry nor safe reopening,
so renewal returns a named proof-required block and allocates no provider
effect. Release remains separately gated, so registration is not by itself a
send path. Merging this checked boundary records no evidence or authorization,
deploys nothing, activates no hosted gate or provider credential, authorizes no
paid effect, performs no paid call and sends no email. Hosted
deployment/configuration, observed provider acceptance, explicit authorization
and the real staging send remain separate release actions. A committed
revocation prevents a future admission; it cannot cancel an effect already
admitted or in flight. The route builds the Instantly adapter from
`lib/sending-infrastructure.ts` once per request and hands the reconciler and
provisioner `null` when `INSTANTLY_API_KEY` is absent. `pnpm test:integration`
verifies that exact registry through the local Inngest server, invokes the
canary, proves one registered Role-sending setup row goes `pending → succeeded`
through the real generic dispatcher and on to the provisioner, which without a
key records the synthetic sending domain as
`failed`/`provider_not_configured`, and invokes the reconciler without a key to
prove it records the global connection as
`disconnected`/`provider_not_configured`. It also traverses the real local
Strategy commands, A4 dispatcher, and Strategy workers with test-only fakes and
verifies an unapproved immutable version plus a durable conversation
outcome/proposal path. Deploy workflows assert the same IDs and trigger counts.
Deterministic tests compose the real A3 factories with a fake research port and
the real A4 factories with fake Strategy generator/agent ports. Production
selects the bounded A3 OpenAI port from workflows-only configuration and each A4
OpenAI port only when that capability's exact-`1` gate and the shared key are
both present; independent default-off gates otherwise keep the unavailable
sentinel. This deliberately small function list needs no separate registry
abstraction. A full-stack feature adds its consumer function when it introduces
the corresponding execution behavior.

The exact registered function IDs are:

- `infrastructure-canary`
- `dispatch-outbox-v1`
- `dispatch-a2-outbox-v1`
- `dispatch-a3-company-brain-outbox-v1`
- `dispatch-a4-strategy-outbox-v1`
- `dispatch-a5-sourcing-outbox-v1`
- `generate-role-brain-v1` and `generate-role-brain-v1-failure`
- `generate-role-brain-diff-v1` and `generate-role-brain-diff-v1-failure`
- `generate-company-brain-v1` and `generate-company-brain-v1-failure`
- `generate-strategy-v1` and `generate-strategy-v1-failure`
- `respond-to-strategy-message-v1` and
  `respond-to-strategy-message-v1-failure`
- `enqueue-due-company-brain-refreshes-v1`
- `reconcile-provider-v1`
- `reconcile-sending-v1` (registered; controls, provider state, and complete history recover)
- `provision-role-sending-v1`
- `draft-campaign-copy-v1` and `draft-campaign-copy-v1-failure`
- `enrich-campaign-member-v1` and `enrich-campaign-member-v1-failure`
- `enrich-publication-v1`
- `launch-campaign-v1` and `launch-campaign-v1-failure`
- `join-ready-sending-mailboxes-v1`
- `release-sends-v1`
- `stop-enrollment-v1`
- `process-webhook-inbox-v1`
- `redact-webhook-payloads-v1`
- `execute-provider-command-v1` and `execute-provider-command-v1-failure`
- `renew-sending-days-v1`
- `execute-sourcing-run-v1` and `execute-sourcing-run-v1-failure`
- `evaluate-sourcing-result-v1` and its SDK-registered failure handler
- `execute-candidate-import-v1`
- `generate-strategy-expansion-v1` and
  `generate-strategy-expansion-v1-failure`
- `recover-a5-sourcing-v1`

This is a checked local/release contract, not evidence that these functions
were synced to a hosted environment, that an A4 gate or enrichment capability
was enabled, or that a provider was called.

`apps/workflows/src/app/api/internal/sending-orders/route.ts` is the checked
internal route through which the web app asks whether a sending domain is
available and whether a whole order would be valid, without holding the
Instantly key. It accepts `POST` only, authenticates a `Bearer` token against
`INTERNAL_SERVICE_TOKEN` by comparing SHA-256 digests in constant time, caps the
body at 8 KiB, and validates the request and its own response against the
`@provena/contracts` sending-order schemas, which have no price field. Without
`INSTANTLY_API_KEY` it answers `unverified/not_configured`; a rate limit,
timeout, or other provider failure answers `unverified` rather than a product
outcome, and the worker re-checks at order time. The route performs no side
effect and logs only a correlation ID, mode, outcome, and status. The web app
calls it from one server-only client,
`apps/web/src/lib/workflows/sending-orders-client.ts`, which the Setup Sending
dialog's Server Actions use: once when the CPL leaves the domain field, and
once as a whole-order simulation before `private.setup_role_sending` writes. An
unreachable route is treated as `unverified`, so the order is still recorded.

## Typed event registry

Use Inngest SDK v4 `eventType()` with Zod runtime schemas. Event names use lowercase dot notation under the `provena/` namespace and end in `.v1`. Payload compatibility is explicit through the name suffix, SDK event version, and `schemaVersion`.

Every event extends this PII-minimized envelope:

```ts
const eventEnvelope = z.object({
  schemaVersion: z.literal(1),
  correlationId: z.string().uuid(),
  causationId: z.string().uuid().nullable(),
  outboxEventId: z.string().uuid().nullable(),
  companyId: z.string().uuid().nullable(),
  roleId: z.string().uuid().nullable(),
  candidacyId: z.string().uuid().nullable(),
  recordId: z.string().uuid(),
});
```

Events contain opaque durable IDs and non-sensitive control values only. They never contain a name, email, LinkedIn URL, transcript, JD text, message body, candidate profile, Slack message text, provider token, or raw webhook. A handler reloads authorized current state inside the step that uses it. Step names, inputs, outputs, and thrown errors follow the same rule because Inngest persists them.

Initial registry:

| Event name                                               | `recordId` means                          | Consumer                         |
| -------------------------------------------------------- | ----------------------------------------- | -------------------------------- |
| `provena/outbox.scan.requested.v1`                       | requested Outbox Event or scan request ID | dispatcher                       |
| `provena/webhook.process.requested.v1`                   | Webhook Inbox row                         | inbox processor                  |
| `provena/company-brain.generate.requested.v1`            | pending Company Brain `app.job_runs.id`   | brain generator                  |
| `provena/role-brain.generate.requested.v1`               | Role Brain generation request/AI run      | brain generator                  |
| `provena/role-brain.diff.requested.v1`                   | Role Brain weekly-diff job                | brain diff generator             |
| `provena/campaign-copy.draft.requested.v1`               | campaign copy draft `app.job_runs.id`     | `draft-campaign-copy-v1`         |
| `provena/strategy.generate.requested.v1`                 | Strategy generation request               | strategy generator               |
| `provena/strategy-agent.respond.requested.v1`            | Strategy agent turn `app.job_runs.id`     | strategy agent                   |
| `provena/sourcing-run.execute.requested.v1`              | Sourcing Run                              | `execute-sourcing-run-v1`        |
| `provena/sourcing-result.evaluate.requested.v1`          | exact Run result work                     | sourcing evaluator               |
| `provena/candidate-import.execute.requested.v1`          | exact candidate-import job                | `execute-candidate-import-v1`    |
| `provena/strategy-expansion.generate.requested.v1`       | exact thin-Run proposal job               | `generate-strategy-expansion-v1` |
| `provena/strategy-feedback-review.generate.requested.v1` | exact pre-run feedback-review job         | feedback-review generator        |
| `provena/publication.enrich.requested.v1`                | Campaign Publication Batch                | enrichment workflow              |
| `provena/provider-command.execute.requested.v1`          | idempotent provider command               | provider command executor        |
| `provena/role-sending.setup.requested.v1`                | sending domain                            | `provision-role-sending-v1`      |
| `provena/role-sending.mailbox.requested.v1`              | sending inbox                             | `provision-role-sending-v1`      |
| `provena/reply.classify.requested.v1`                    | Reply                                     | classifier                       |
| `provena/message-draft.generate.requested.v1`            | Message Draft                             | `generate-message-draft-v1`      |
| `provena/triage-classification.run.requested.v1`         | reply classification job                  | `classify-reply-v1`              |
| `provena/triage-reply.send.requested.v1`                 | Triage reply send                         | `send-triage-reply-v1`           |
| `provena/provider.reconcile.requested.v1`                | Provider Connection/cursor                | `reconcile-provider-v1`          |
| `provena/sending.reconcile.requested.v1`                 | Provider Connection/cursor                | `reconcile-sending-v1`           |
| `provena/recovery.scan.requested.v1`                     | recovery scan record                      | stale-work recovery              |

Every live Outbox event type maps one-to-one to a registry entry in checked-in
code. Unknown event names or schema versions are dead-lettered with a safe
operator task; they are never guessed or silently discarded.

The five A5 event names above are the version-1 contract locked by A5-01. The
Run-execute event is now produced by the protected A5-05 command, claimed only
by the dedicated A5 dispatcher, and consumed by the registered A5-06 worker.
The result-evaluation, Candidate-import, Strategy-expansion, and feedback-review
events now have database-reserved producers and registered consumers. The registered Search executor selects its reviewed provider only with the
workflows-only exact-`1` `A5_SOURCING_SEARCH_ENABLED` gate and Crust key;
database account, prompt, budget and paid-call fences remain authoritative.
No hosted gate has been enabled.

The three Triage event names above, `provena/triage-classification.run.requested.v1`,
`provena/message-draft.generate.requested.v1` and
`provena/triage-reply.send.requested.v1`, are registered version-1 contracts
pinned by TRI-01 ahead of their producers. Each carries the matched reply's
Company, Role and Candidacy identifiers and its durable outbox row, and is
published by the generic dispatcher in the interactive lane. No migration
produces them and no function consumes them yet: the classification producer
lands with Triage migration 1, the message draft producer with migration 2 and
the reply send producer with migration 3.

## Function policy

Every function has a stable ID, explicit trigger, owner lane, retry count, concurrency policy, and idempotency test. Initial limits are conservative and changed only from provider measurements:

| Function ID                                         | Trigger                                             | Lane        | Retries | Initial concurrency                  |
| --------------------------------------------------- | --------------------------------------------------- | ----------- | ------- | ------------------------------------ |
| `dispatch-outbox-v1` (live)                         | scan event plus `*/1 * * * *` cron                  | recovery    | 8       | 1 per environment                    |
| `dispatch-a2-outbox-v1` (live)                      | scan event plus `*/1 * * * *` cron                  | recovery    | 8       | 1 per environment                    |
| `dispatch-a3-company-brain-outbox-v1` (live)        | scan event plus `*/1 * * * *` cron                  | recovery    | 8       | 1 per environment                    |
| `dispatch-a4-strategy-outbox-v1` (live)             | scan event plus `*/1 * * * *` cron                  | recovery    | 8       | 1 per environment                    |
| `dispatch-a5-sourcing-outbox-v1` (registered)       | scan event plus `*/1 * * * *` cron                  | recovery    | 8       | 1 per environment                    |
| `enqueue-due-company-brain-refreshes-v1` (live)     | daily `17 2 * * *` cron                             | recovery    | 5       | 1 per environment                    |
| `process-webhook-inbox-v1`                          | webhook-process event plus one-minute recovery scan | interactive | 8       | 4 total (global, not per connection) |
| `redact-webhook-payloads-v1`                        | hourly at minute 17                                 | recovery    | 5       | 1 per environment                    |
| `generate-company-brain-v1`                         | Company Brain event                                 | bulk        | 5       | 2 total; 1 per Company               |
| `generate-role-brain-v1`                            | Role Brain event                                    | bulk        | 5       | 4 total; 1 per Role                  |
| `generate-role-brain-diff-v1`                       | Role Brain weekly-diff event                        | bulk        | 5       | 4 total; 1 per Role                  |
| `draft-campaign-copy-v1` (live)                     | campaign copy draft event                           | bulk        | 5       | 4 total; 1 per Role                  |
| `generate-strategy-v1`                              | Strategy event                                      | bulk        | 5       | 4 total; 1 per Role                  |
| `respond-to-strategy-message-v1`                    | Strategy-agent event                                | interactive | 5       | 4 total; 1 per Role                  |
| `execute-sourcing-run-v1` (registered)              | Sourcing Run event                                  | bulk        | 5       | 4 total; 1 per Role                  |
| `evaluate-sourcing-result-v1` (registered)          | exact Run-result event                              | bulk        | 5       | 4 total; 2 per Role                  |
| `recover-a5-sourcing-v1` (registered)               | reconciliation wake plus `*/2 * * * *` cron         | recovery    | 8       | 1 per environment                    |
| `execute-candidate-import-v1` (registered)          | exact candidate-import event                        | bulk        | 5       | 4 total; 1 per Role                  |
| `generate-strategy-expansion-v1` (registered)       | exact thin-Run proposal event                       | bulk        | 5       | 2 total; 1 per Role                  |
| `generate-strategy-feedback-review-v1` (registered) | exact feedback-review event                         | bulk        | 5       | 2 total; 1 per Role                  |
| `enrich-campaign-member-v1` (registered)            | strict child-delivery event                         | integration | 5       | 2 total; 1 per work item             |
| `enrich-publication-v1` (registered)                | strict publication event                            | integration | 2       | 2 total; 1 per Role                  |
| `execute-provider-command-v1`                       | provider command event                              | interactive | 8       | 4 total; 1 per Role                  |
| `renew-sending-days-v1`                             | `*/15 * * * *` cron                                 | integration | 8       | 1 per environment                    |
| `classify-reply-v1`                                 | Reply event                                         | interactive | 5       | 10 total                             |
| `generate-message-draft-v1`                         | Message Draft event                                 | interactive | 5       | 10 total                             |
| `provision-role-sending-v1` (live)                  | role-sending setup and mailbox events               | interactive | 8       | 4 total; 1 per Role                  |
| `reconcile-provider-v1` (live)                      | reconcile event plus `*/15 * * * *` cron            | integration | 8       | 1 per environment                    |
| `reconcile-sending-v1` (registered)                 | Sending reconcile event plus `*/5 * * * *` cron     | integration | 3       | 1 per environment                    |
| `recover-stale-work-v1`                             | 5-minute cron                                       | recovery    | 5       | 1 per environment                    |

`process-webhook-inbox-v1` is the exception to the keyed pattern above, and
deliberately so. Its claim is scan-shaped — `claim(batchSize, leaseSeconds)`
returns whatever is due on any connection — and its one-minute recovery cron
invokes it with no connection in hand, so a per-connection key would bound the
event-triggered path while the scan walked straight past it. The bound is
therefore global. Connection identifiers still travel in the envelope and are
still validated for scope; they are not a concurrency key.

When the SDK supports two concurrency clauses, enforce both the total and keyed value. When a third ordering constraint is needed, use database claims/aggregate versions—not an in-memory mutex. Bulk work never shares a concurrency key with interactive Slack/Triage work.

### Retry classification

- Zod validation, unsupported schema version, suppression/gate failure, revoked authorization, and known permanent provider rejection are non-retryable and create an operator-safe terminal result.
- HTTP `429` and explicit provider reset times use retry-after semantics. Crust sends `x-ratelimit-reset` on every answer while requests remain, so a sourcing Crust adapter reports that reset as a cooldown only when `x-ratelimit-remaining` is 0, missing or malformed, or the answer is a `429` (PRO-187).
- timeouts, `408`, most `5xx`, connection resets, and lease conflicts are retryable.
- `401`/`403` is retryable once only when credential refresh exists; otherwise mark the Provider Connection degraded/revoked and create an operator task.
- `409` is reconciled against provider state before retrying.
- unknown errors retry only behind an idempotent step and alert after the retry budget.

Initial Role Brain extraction is additionally fenced by a 120-second database lease and opaque claim token carried through claim, completion, and failure.
Retryable Inngest executions may reclaim the same pending logical job only after
the prior fenced failure returns. A newer transcript retires unclaimed work
without a provider call. An expired processing claim is never reset in place:
the protected Member request retires it and creates one lineage-linked successor,
up to six recovery generations. The read projection exposes superseded and
expired attempts as controlled retry states before that atomic recovery write.

The weekly Role Brain diff worker also sends one foreground, non-streaming,
non-stored request with disabled truncation. Its provider projection removes
unsupported `uniqueItems` while the immutable prompt pin and runtime duplicate
checks remain unchanged. Generation can persist only reviewable proposals; it
cannot decide, apply, approve, or move a Brain pointer. If the base changes after
claim, completion marks the change set stale and cannot persist proposals. Its
claimed Job and AI Run recovery remains the explicit A07a boundary.

Every provider call has an `AbortSignal` and explicit timeout. Initial HTTP timeouts are 10 seconds for interactive provider calls and 30 seconds for search/AI requests; longer operations must be asynchronous provider jobs or separate durable steps.

## Transactional outbox dispatcher

Business commands write `app.outbox_events` in the same transaction as projections/events. A web Server Action/Route Handler schedules `inngest.send(provena/outbox.scan.requested.v1)` with Next.js `after()` only after commit; workflow code performs the equivalent post-transaction send in a separate step. This is a latency optimization only and `after()` must never contain the business effect itself.

The dispatcher `dispatch-outbox-v1` (`apps/workflows/src/inngest/outbox-dispatcher.ts`) also runs every minute with `concurrency: 1` and eight retries. Its scan trigger carries no event schema: the function reads PostgreSQL rather than the wake payload, and a schema there would make a manual invocation (`inngest api invoke-function provena-workflows dispatch-outbox-v1 --data '{}'`) fail validation. Inside its single `dispatch-outbox-batch` step it loops over batches until a claim returns no rows or 200 seconds have elapsed, whichever comes first, so a run finishes inside the client's 240-second checkpoint limit and the lease; the next minute's cron takes whatever remains. Each batch:

1. calls `private.claim_outbox_events(batch_size => 50, lease_seconds => 300, worker_id, claim_token, dispatchable_event_types => outboxEventNames)`, the five-argument claim; the caller passes the registry's names from `@provena/contracts`, the database adapter and the function validate the list as a non-empty set of distinct `provena/<name>.vN` names, and only rows whose `event_type` is on it are claimed;
2. validates each stored `event_type`, `schema_version`, and ID-only payload with the event registry;
3. sends each event using the Outbox UUID as the external event ID;
4. calls `private.mark_outbox_published(id, claim_token, inngest_event_id)` only after acceptance;
5. calls `private.fail_outbox_event(...)` with a redacted failure class when publication fails;
6. releases/reclaims the five-minute lease and schedules failed publication attempts after 5 seconds, 30 seconds, 2 minutes, 10 minutes, 30 minutes, 2 hours, and 6 hours, with deterministic +/-20% jitter derived from the Outbox UUID;
7. after the eighth failed publication attempt or 24 hours since first eligibility—whichever arrives first—marks the row dead-letter and creates an `operator_tasks` row.

The dispatcher marks publication per row, never per batch, and logs one sanitized line per row (`outbox_event_id`, `event_name`, `outcome`, `error_code`) plus a count summary as the step result; payload contents are never logged. A database failure surfaces as `outbox_dispatch_failed` with the cause attached so Inngest retries the step. If Inngest accepted an event but the database acknowledgment failed, the event is sent again; the consumer's idempotency record makes the duplicate harmless. Use the Outbox UUID as the Inngest event ID and benefit from Inngest's 24-hour event-ID deduplication, but never treat that time-bounded platform dedupe as authoritative—database idempotency remains permanent for the effect's required retention.

The A3 Company path is a separate capability-specific dispatcher. Its
application/database port exposes no event-name argument and its SQL pins the
single Company event again on claim, mark, and failure. It first recovers
expired two-minute generation leases and ten-minute published-but-unregistered
starts, then applies the same per-row publication discipline through the
Company-only functions. A Company row older than 24 hours atomically
dead-letters the row, fails its exact pending job, and opens a content-free
operator task. New Company work carries a null `causationId`; manual initial or
refresh retries and both execution/start recovery paths carry the preceding
outbox UUID. The shared Company envelope accepts exactly those UUID-or-null
values while keeping Role/Candidacy IDs null and rejecting extra payload keys.
The checked production composition registers the bounded research adapter.
`enqueue-due-company-brain-refreshes-v1` runs daily at 02:17 UTC with concurrency
one and calls only the bounded database enqueue function. The ordinary minute
dispatcher later publishes those committed IDs-only intents; the scheduler
never invokes OpenAI directly.

The A4 Strategy path is likewise isolated behind an exact two-event registry for
generation and agent responses. Before each dispatch pass it recovers only
expired Strategy generation/agent work, then uses
the same batch, lease, publication, retry, and dead-letter discipline as the
generic lane. `generate-strategy-v1` registers the exact delivery before its
single sensitive step reloads the pinned Brains, Strategy base, and prompt from
PostgreSQL. Claim tokens, heartbeats, exact pointer/lock comparisons, and the
original failed run ID fence completion and terminal handling. With pool
refinement, each `generate-strategy-candidate-{i}` step is one model call: a
validation-refused candidate is recorded with its closed sub-code and retried
by the next iteration within the three-call budget (PRO-203), and
`fail-strategy-generation-after-refusals` fails the job from durable candidate
rows only when no candidate of the cycle was valid.
`respond-to-strategy-message-v1` uses the same registration/fencing sequence at
interactive concurrency four and per-Role concurrency one. Staging's Inngest
plan permits at most five concurrent steps, and rejects app registration when
any function exceeds that limit. Inngest also enforces the account's shared
ceiling across functions. The agent's sensitive step reloads the exact private
conversation and Strategy history plus every pinned base; message text never
crosses the event or durable workflow-step boundary.
The built route selects each reviewed OpenAI adapter independently only when
`A4_STRATEGY_GENERATION_AI_ENABLED` or
`A4_STRATEGY_AGENT_AI_ENABLED`, respectively, is exactly `1` and
`OPENAI_API_KEY` is present. Every other branch uses the corresponding
unavailable sentinel. Both adapters make one bounded, non-streaming Responses
request, disable tools and SDK retries, set `store: false`, and return only safe
error and usage metadata. The reviewed prompt catalog rows are inactive, so the
default checked state rejects new intent before provider execution. Local
integration harnesses inject deterministic fakes and assert both one unapproved
schema-v2 generation and the durable four-outcome/proposal path.

Alert thresholds: oldest eligible unpublished row over 2 minutes, over 100 eligible rows, any interactive row over 1 minute, or any dead letter.

## Webhook inbox

Inbound HTTP routes do only verification and durable acceptance:

1. read exact raw bytes once and reject oversized bodies before JSON parsing;
2. compare the configured static bearer in constant time; Instantly supplies no HMAC or usable replay timestamp;
3. derive the stable content ID from the observed immutable envelope fields and retain a separate raw-body checksum;
4. call `private.accept_webhook_event(...)` using the workflows worker database role;
5. commit the raw artifact reference/minimal envelope and enqueue an Outbox event in one database command;
6. acknowledge with the provider-required response;
7. schedule a best-effort outbox wake with Next.js `after()` after acknowledgment/commit.

The inbox processor uses a five-minute claim lease and parses the stored provider payload with a versioned adapter schema. SND-11 records known facts as pending observations for the later feature-owned consumers; informational and unknown events are inert, and unmatched identity is retained with content-free operator evidence. Duplicate delivery returns the original acceptance outcome without repeating business effects.

Raw payload content is restricted and redacted after 30 days in bounded hourly
batches. A still-pending delivery is dead-lettered before redaction rather than
being left claimable without its evidence. Hashes, routing identity, outcomes
and observation references remain; logs retain only delivery IDs, sizes,
timestamps, checksums, and safe error classes.

## HTTP ingress routes

All routes below use the Node.js runtime.

| Route                                               | Authentication                                                            | Synchronous responsibility                                                   | Target response                                    |
| --------------------------------------------------- | ------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | -------------------------------------------------- |
| `GET /auth/callback`                                | Supabase PKCE code + state                                                | exchange, verified Member bind, safe redirect                                | under 2 seconds                                    |
| `POST /api/slack/events`                            | Slack raw-body signature and timestamp                                    | URL challenge or durable accept; open required modal when action requires it | acknowledge under 3 seconds; target under 1 second |
| `POST /api/webhooks/instantly/[connectionPublicId]` | provider signature/secret, opaque public connection ID, and replay window | durable inbox accept                                                         | under 2 seconds                                    |
| `GET /api/health`                                   | public                                                                    | static process/version liveness                                              | under 100 ms                                       |
| `GET /api/ready`                                    | bearer `HEALTHCHECK_TOKEN`                                                | database reachability + schema range                                         | under 1 second                                     |
| `GET/POST/PUT /api/inngest`                         | Inngest signing protocol                                                  | function registration/invocation                                             | platform limit; workflow app only                  |
| `POST /api/internal/sending-orders`                 | bearer `INTERNAL_SERVICE_TOKEN`                                           | domain availability or order simulation; no side effect, no price            | under 10 seconds; workflow app only                |

Return `401` for a failed machine signature without revealing why. Return success for an already accepted duplicate. Rate-limit by provider/installation plus source network as a secondary signal; never trust IP allowlisting alone.

## Slack Connect contract

V1 has one Provena-workspace installation and HTTPS transport. Configure the Slack app manifest in a checked-in redacted template under `packages/integrations/src/slack/manifest.yaml`; environment-specific URLs/IDs are injected during setup, and tokens are never in the manifest.

Use Bolt's schemas, middleware contracts, and Web API client behind a small Fetch-compatible custom Receiver owned by the Next.js Route Handler. The receiver must preserve raw bytes for signature verification before decoding Events API, block-action, and view-submission payloads; it must not start an Express listener or another HTTP server inside Vercel.

Minimum bot scopes are reviewed against actual methods and begin with `chat:write`, `channels:history`, `channels:read`, `groups:history`, `groups:read`, and the minimum user/profile lookup scope needed for external actors. Remove unused scopes after the compatibility test. Subscribe only to thread/channel events required by the PRD and guard against bot-self events.

### Candidate-card actions

- `action_id` and `callback_id` values are stable, versioned constants, not localized labels.
- Slack `value` fields contain only an opaque signed action reference, never candidate data. The server resolves Submission/Company/Role from PostgreSQL.
- Approve uses the button's short-lived `trigger_id` to open a confirmation modal synchronously. Its note field is optional; no decision exists until the modal submission is durably accepted and processed idempotently. A supplied note is normalized as a client message/decision note.
- Pass uses the button's short-lived `trigger_id` to open a feedback modal synchronously with Role Brain anti-pattern quick picks and free text. Modal metadata contains a short-lived opaque action reference. Submission validation rejects empty feedback via Slack field errors; no Pass decision exists until a non-empty modal is durably accepted.
- Opening either modal is the sole synchronous Slack Web API exception on ingress. Acknowledge the button within three seconds after `views.open`; acknowledge a valid view submission only after the protected database command commits, and return Slack field errors within the same deadline for invalid feedback.
- Every action verifies the Slack channel is active and mapped to the Submission's Company/Role, the actor is present in that Connect channel context, the action reference is fresh, and the Submission is still pending.
- A repeated or stale action receives an already-decided/stale UI response and cannot overwrite the decision.

### Threads

Store `channel_id`, card `message_ts`, and `thread_ts` on the Submission/provider mapping. Thread events are matched by installation + channel + thread timestamp, normalized into the unified message tables, and deduplicated by Slack event ID/message timestamp. Edits/deletions preserve provider provenance and audit rather than erasing canonical decision facts. Thread text is visible in the OS but does not enter V1 learning unless separately captured as structured Approve/Pass feedback.

### Pre-launch compatibility gate

Using two real sandbox workspaces joined through Slack Connect, prove and record fixtures for:

- external client user sees and clicks both card buttons;
- Provena-installed app receives the external action;
- both decision modals open for the external user, and Pass validates required feedback;
- Approve's optional note and Pass feedback payloads identify actor/channel correctly;
- external and Provena-side thread messages, edits, and duplicate deliveries arrive as expected;
- bot can post/update cards and read the thread with selected scopes;
- Connect channel ID changes/shares and app removal produce safe degraded behavior.

Failure blocks client launch and requires superseding [ADR 0004](./adr/0004-slack-connect-topology.md). Do not quietly add Socket Mode or client OAuth.

## Provider adapter contract

Provider SDKs and HTTP clients are isolated behind application ports. A representative base contract is:

```ts
type ProviderCallContext = {
  providerConnectionId: string;
  idempotencyKey: string;
  correlationId: string;
  deadline: Date;
  signal: AbortSignal;
};

type ProviderReceipt = {
  externalId: string | null;
  acceptedAt: string;
  rawArtifactId: string | null;
};

type ProviderErrorKind =
  | "invalid_request"
  | "unauthorized"
  | "rate_limited"
  | "transient"
  | "permanent"
  | "conflict"
  | "unknown";
```

Each method accepts an internal validated input plus `ProviderCallContext`, returns a normalized result/receipt, and throws only the typed provider error with redacted metadata. It must define:

- request/response Zod schemas;
- timeout, retry, and rate-limit mapping;
- idempotency support or Provena-side reconciliation substitute;
- pagination/cursor semantics;
- raw artifact retention and redaction;
- fake adapter and fixture-driven contract tests;
- health/capability probe that performs no side effect;
- reconciliation method for any state it can mutate.

### Adapter ownership

Crust account discovery is separate from every paid endpoint adapter. Its
workflows factory selects one bounded account-capability adapter only when
`CRUSTDATA_API_KEY` is configured. It performs the unfiltered
`/account/endpoints` inventory and `/account/credits` reads under one ten-second
deadline, with no retry and a 256 KiB bound per response. The neutral projection
retains only the reviewed API version, aggregate/endpoint rates, three endpoint
states, known field evidence, credits and safe receipts. It emits independent
Search/Profile proofs plus B's exact existing Contact observation/proof wire.
Any positive discovery charge becomes the monotonic
`provider_discovery_billed` account stop. The publication parent and existing
reconciler share this coordinator; constructing it makes no request and account
discovery alone authorizes no paid call.

The separate Professional Search adapter has one fixed
`POST https://api.crustdata.com/person/search` operation for API `2025-11-01`,
an exact professional-only field projection, an injected transport, a
thirty-second deadline, a 20 MiB response limit, and a 500-row ceiling. It does
not retry, paginate, perform Contact or Profile enrichment, or accept caller
URL/method/field overrides. The application layer strips unsolicited contact
data, quarantines individual invalid rows with bounded structural evidence, and
preserves truthful cursor, cardinality, byte, checksum, request-ID and exact
milli-credit evidence at their private boundaries.

Search photo paths have one explicit adapter alias: the durable
`professional_network.profile_picture_permalink` field identity maps to
`basic_profile.profile_picture_permalink` in Search permissions, requests and
responses. The selected account's free metadata confirms the latter path.
Exact leaf permission is required; a parent grant or the legacy path alone does
not grant the wire field, and an explicit denial takes precedence. Profile
Enrich keeps its independent permission mapping. The normalizer accepts current
Search photos from `basic_profile`, retains older receipt support, and preserves
the stable snapshot evidence ID. Stored requests and receipts are not rewritten.

The Search normalizer also handles the wire formats observed in the selected
account on September 10, 2026: positive numeric position IDs become canonical
strings (zero means unavailable), employment timestamps retain their calendar date, and numeric education
years retain year precision. Blank optional text and URLs become absent evidence;
line breaks and tabs in professional text become spaces. An employer ID of zero
is unknown, while a Person ID of zero still fails identity validation. Returned
employer `professional_network_id` maps to the existing employer evidence field.
Blank industry entries are omitted. Bare company domains become HTTPS links;
company websites otherwise preserve HTTP or HTTPS without credentials. Profile and
image URLs retain their HTTPS requirement. Other protocols, malformed dates,
unsafe numeric IDs and unexpected value types still quarantine the affected row.
A retained 100-profile real Search response passed normalization after these
changes; regression fixtures use synthetic identities and content with those
observed shapes. Rejected raw profiles are not retained by the product, and an
already-completed all-quarantined receipt cannot be repaired by event replay.
The snapshot schema follows the exact stored request projection: a V1 request
normalizes to unchanged version-1 snapshots, and a V2 request (A5-17) produces
version 2 with profile update date, ranking and normalized title plus
per-employment seniority, function, raw tenure, company status, headcount range,
employment type, default flag and location. Those additive facts are read
through `sourcingCrustResponseAliasManifestV2`; an unfamiliar value for one of
them is recorded as `unsupported` and never quarantines the row. A synthetic
100-row regression in each schema asserts that a response shaped like observed
output is accepted whole.
Strategy capability contexts preserve finite, nonnegative fractional credit
balances exactly, matching account discovery and the existing SQL validator.
Rate limits remain integers. A fractional balance after a per-profile charge
does not make the account unavailable or change the stored spending ceilings.

[`execute-sourcing-run-v1`](../apps/workflows/src/inngest/execute-sourcing-run.ts)
registers the exact committed Run envelope, enters the database-paid-call fence,
and consumes only the durable receipt after settlement. Admission reserves the
pinned cost and rate permit, a committed `calling` transition precedes the sole
HTTP operation, and settlement owns the attempt, effect, permit, billing and
normalized receipt atomically. Receipt ingestion is deterministic in chunks of
at most 50 and idempotently converges Person, identifier, immutable snapshot and
Run-reference rows. A pre-dispatch crash can wait out its lease and recover; a
possibly dispatched or consumed attempt cannot call again without the one
server-priced, active-Member-authorized replacement. Step results carry only
IDs, counts and closed outcomes. Production composition selects the reviewed Professional Search port only
with exact-`1` `A5_SOURCING_SEARCH_ENABLED` and the workflows Crust key.
Otherwise it injects the unavailable port. A5-06 made no provider call; the
A15 free account observation and blocked live acceptance are recorded separately.

The discovery reservation consumes the first credentialed read and stages an
exact, expiring discovery permit on the aggregate token row. While that permit
is active, every other Search, Profile and Contact admission waits. The adapter
paces the credits read from the permissions request's actual dispatch time by
the stricter of the durable and newly observed aggregate caps, also honoring a
successful permissions response's response-relative rate-window reset before
that read when it is an enforced cooldown (remaining requests 0, missing or
malformed), and refuses when either boundary cannot fit the same ten-second deadline. Exact normal
settlement clears the permit and advances the aggregate boundary from
settlement; lost, late, billing-stopped or revoked work leaves the permit to
expire. Thus a slow permissions response or newly reported restrictive cap
cannot let another endpoint race between the two account reads.

The registered child worker uses the separate
[`enrichment-member-provider.ts`](../apps/workflows/src/lib/enrichment-member-provider.ts)
factory: the existing workflows-only `CRUSTDATA_API_KEY` selects the Crust adapter; without it the
port is unavailable. Construction makes no request. The parent is registered and
the existing reconciler consumes recovery. M5 writes fresh account proof only
from complete validated discovery; missing proof waits without a paid call.

[`enrich-campaign-member-v1`](../apps/workflows/src/inngest/enrich-campaign-member.ts)
consumes `provena/campaign-member.enrich.requested.v1`. Its strict child schema
carries work, membership, request-outbox and correlation IDs, generation and
delivery ordinal; it adds no outbox registry entry. One sensitive operation acknowledges
the complete delivery and then claims through M4 with `expectedDeliveryOrdinal`.
The admission transaction checks that ordinal under the work lock: recovery
between acknowledgement and claim makes the old request stale before it can
reset successor evidence or call. Acknowledgement alone is never call permission.
Only an admitted attempt with a current permit can make the one bounded,
thirty-second provider call; atomic settlement owns the attempt, provider effect,
contact, membership and permit together. Profiles, addresses, claim tokens and
provider responses stay inside the operation. Driver/unknown-settlement errors
become fixed `enrichment_member_unavailable` errors inside `step.run`, without a
raw cause or compensating settlement.

Five transport retries are distinct from M4's paid-call and ambiguity budgets.
Every persisted wait uses `step.sleepUntil` outside the sensitive operation and a
new step ID for fresh admission on wake. After 32 waiting cycles the worker
returns `deferred` with the persisted next-eligible time; it does not fail the
work or spend a lost-fanout allowance. M4's claimed-wait recovery contract keeps
it discoverable after that deadline and owns any successor ordinal; the existing
reconciler now consumes those reservations. Actual runtime fault proof remains a
release requirement. The registered
`onFailure` checks the original request/generation/ordinal again and can fail
only unadmitted transport work. Processing, stale and possibly paid owners remain
recovery-owned; its unavailable error is the fixed
`enrichment_member_failure_unavailable`. No error path dispatches directly.

[`enrich-publication-v1`](../apps/workflows/src/inngest/enrich-publication.ts)
accepts only the existing strict publication envelope. It reloads and checks
the canonical Company, Role, batch, outbox, causation and correlation before
registering the stored generation. It reads at most five keyset pages of 100 work
items and verifies the complete set before fanout. Initial children reserve
ordinal 0; per-page DB-only reservation/acknowledgement steps keep 500 individual
SDK sends within 518 durable steps. Every send step/event ID contains the exact
work/generation/request/ordinal identity. Reservation owns correlation, and a
lost acknowledgement is explicitly unknown rather than proof of failed delivery.
This parent has no `onFailure` handler: canonical missing-parent/child recovery
belongs to M4. No child event is added to the outbox registry.

The parent and reconciler share
[`enrichment-connection-probe.ts`](../apps/workflows/src/inngest/enrichment-connection-probe.ts).
A durable step records one request token and timestamp before reservation and
network work. A5-02's shared reservation takes the aggregate token row before
the canonical Crust connection, then checks the latest accepted request
watermark, a thirty-second lease and fifteen-minute minimum cadence. Requests
older than thirty seconds or over five seconds ahead of DB time cannot admit;
replay of a token never makes another request. Proofs live forty-five minutes.
A proof younger than the cadence answers `current`. An older current proof
answers `current` only until the cadence allows a refresh, then a refresh is
leased ahead of expiry while the previous proof stays consumable; its settlement
replaces or clears that proof. Expired unsettled leases clear
proof and remain unknown. Retry-After extends the next eligible time from
settlement time without renewing proof freshness and also extends the aggregate
A/B cooldown before the staged permit is released.

The sensitive discovery step returns only strict safe observation and lease
evidence. Separate retryable steps persist health or a monotonic positive-charge
stop; failed writes never become an in-memory success. A late billing receipt
can stop discovery after lease expiry, while a revoked row remains unchanged
and receives only a redacted audit. Complete endpoint and required-field grants
plus a positive endpoint rate produce only that endpoint's fresh proof. Unknown
credits remain unknown; zero credits clears every proof and holds Contact work.
Transient/account failures clear every proof, while an isolated endpoint denial
cannot poison another endpoint. No healthy probe clears a prior batch hold.
Reservation and shared settlement take the aggregate token row before the
canonical connection, including when the previous cap is null; settlement can
conservatively tighten a newly observed cap. The reservation's exact staged
permit blocks every other credentialed A/B admission until normal settlement
clears it or its thirty-second lease expires. The retained legacy Contact
adapter accepts the durable aggregate cap, paces its second account read from
the first dispatch while honoring successful Retry-After, and its compatibility settlement takes the token row before
the connection to finalize only the exact staged permit. It still clears rather
than manufactures A proofs. Paid B admission keeps its own physical gate, then
the aggregate token row, connection and attempt/effect locks. No discovery path
takes a batch or Person lock.

The reconciler schedules the Crust probe and its unchanged Instantly step
independently with SDK parallel steps, retaining the existing eight-retry policy
and exact Instantly step identity. Retried Crust settlement reuses its actual
checkpointed evidence and cannot repeat HTTP; either provider's failure cannot
prevent the other's step from completing. No additional function is registered.
The absent workflows key selects the unavailable discovery port and records
disconnected configuration without a network request.

[`enrichment-recovery.ts`](../apps/workflows/src/inngest/enrichment-recovery.ts)
runs inside the existing fifteen-minute reconciler, before its unchanged
Instantly synchronization step. M4 returns separately bounded oldest-first scans
of 100 batches and 100 work items; the consumer processes both without inferring
new intent, ordinals, failure or paid-call permission. A recovered parent retains
its exact original outbox envelope while using a fresh reserved transport ID.
Processing/ambiguous owners stay with M4 attempt recovery. Database/transport
failures return controlled summaries, preserve due work and cannot replay an
already completed Instantly step. Closed counts are the only recovery telemetry;
actual SQL/Inngest failure-path acceptance remains required before release.

The separate manual Crust probe reuses these adapters and the paid adapter's
bounded transport through a private observation hook. Its public proof result
contains known schema paths, counts, closed status tokens and replacement
contacts; arbitrary provider fields and request identifiers are omitted. It
does not expose raw response capture through the product port. Preview is inert,
Phase A requires explicit operator invocation, and Phase B remains unavailable
until reviewed evidence proves the total request cost is at most two credits.
Retrospective charge headers never authorize a repeat. The manual probe was not executed by this change. It adds no separate worker
or cron.

The checked `SendingCampaignPort` Instantly adapter is explicitly constructed
with an injected transport. `release-sends-v1` is its sole production lead-add
caller, and composition selects it only when the independent exact-`1`
`SENDING_RELEASE_ENABLED` gate and `INSTANTLY_API_KEY` are both present. The
worker recovers unfinished batches before fresh admission, fingerprints its
ordered control with the database-authored batch hash, rechecks every safety
operand, then records a fenced dispatch marker immediately before HTTP. An
expired claim with no marker can release its matching effect and requeue; after
the marker, uncertain completion remains reconcile-only. Readback exhausts the
listing before adopting any enrollment; a failed later page cannot certify a
unique identity from an earlier page. Repeated identical provider identities
deduplicate, conflicting provider IDs or enrollment metadata remain unresolved,
and addresses compare using canonical email casing. Pending evidence retains the
debit and recovers through listing without another add. Retryable definite
rejection may release the current fences. Permanent and unauthorized rejection
atomically settle the control and batch, preserve the conservative debit, gate
new admission, and create one operator task; unauthorized also disconnects the
actual provider connection until a successful probe restores it. The adapter
validates campaign and day configuration, scoped lead mutations, webhook
metadata and complete mail-page responses. Mutating timeouts or undecodable
successes retain ambiguity; the adapter never authorizes a retry. Rich mail
observations retain nullable provider links. The separate legacy
`ReplySyncPort` wrapper refuses incomplete attribution without advancing a cursor,
and is also unused by production. No provider credential, runtime gate, or
hosted activation accompanies this checked contract. Synthetic tests prove request/response
handling; physical pacing, continuation, complaint and full-history capabilities
still require the separately authorized proof worksheet.

SND-15's checked mail-history processor passes each durable claim's campaign,
mailbox, opaque cursor history, overlap and frozen upper bound to those reviewed
mail-page methods. It rejects cross-scope rows and cursor cycles, and certifies a
watermark only after an injected store atomically commits an exhausted page.
The checked database repository implements exact-resource leases over
`private.claim_sending_resource_cursor`, checkpoints a newly frozen bound before
returning the claim, persists continuation tokens and exhausted watermarks through
the fenced settlement function, and records each full mail page in one statement
through `private.record_sending_observation` with source `reconcile`. Failed pages
preserve the frozen scan and optional provider retry time in versioned cursor JSON;
not-yet-due claims are released without returning provider work. The reviewed
Instantly campaign runner carries a bounded numeric `Retry-After` on rejected
reads, and the orchestrator anchors it to the post-call settlement time before
the repository stores it. M12.C1 and its checked database adapter supply eligible
mail resources in durable oldest-incomplete order. M12.C1 also supplies
worker-granted, identity-fenced subscription reads and path merges under
`provider_connections.config_json.webhook`. These ports are route-composed only
as the complete history processor set. The outbound-attribution processor
uses the same durable cursor allowance, advances only after every exact provider
row is attributed or durably acknowledged unresolved, and retains typed rate-limit
timing. M12.C1 provides the bounded provisional-candidate read and exact outbound evidence acknowledgement
store as a private-personal-content, security-definer-only port: it returns only
a closed outcome, grants only backup direct reads, and redacts address,
subject, and body columns after ninety days through bounded worker cleanup.
Provider-omitted bodies carry an explicit non-content availability marker; SQL
NULL private content is reserved for the completed redaction state. The
production route composes that candidate read, acknowledgement, source-neutral
observation command, protected reply store and inbound reducer. Complete-history
mail processors and webhook subscription recovery are consumed by the same
production reconcile route. Provider access stays
default-off unless `INSTANTLY_API_KEY`, `INSTANTLY_WEBHOOK_SECRET`, and the
canonical HTTPS `WORKFLOWS_ORIGIN` are all configured. Valid local HTTP app
configuration leaves webhook management unavailable, rather than passing an
invalid subscription scope into the worker and blocking independent history,
reply-handoff and completion recovery. When configured, the scheduled
reconciler exhausts a bounded workspace list before adopting one exact all-events
URL and may create the first registration through the durable provider-effect
store keyed by provider connection. Once identity is stored, a missing/deleted,
duplicate, ambiguous, or unknown registration raises durable operator work and is
never automatically recreated. A disabled registration resumes only from an
exact completed operator task, reconciles before retry, verifies active readback,
and consumes that immutable transition. Configuration absence makes no provider
call. Secret rotation remains unavailable: there is no reviewed durable
secret-version identity or update command, so operations must contain delivery
with polling and follow the runbook rather than changing the secret out of band.
The complete read runtime also projects `listWebhookDeliveries`. The checked lag
inspector exhausts bounded opaque pages and merges only lag metadata after a
complete scan; an unresolved retry group becomes lagging at sixty minutes and a
later successful delivery clears that group's open failure. It never recovers
content or writes provider connection status. The checked database health adapter
path-merges lag evidence without writing the probe-owned connection status;
the canonical route projects this read capability but does not yet schedule its
bounded delivery-log inspection. Transport-lag health therefore remains an
explicit SND-15 residual rather than an inferred healthy state.

| Adapter          | Canonical Provena ownership                                                      | Required V1 operations                                                                                              | Capability gate before live use                                                                   |
| ---------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Crust            | search Strategy/Run, normalized professional snapshot; B owns contact enrichment | one bounded indexed search of 100–500; bounded import profile lookup; enrich published person through B only        | A5 mapping/preflight v2 plus fresh endpoint, projection, rate, cost/cardinality and account proof |
| Clay             | same normalized enrichment outcome                                               | fallback enrich only                                                                                                | enable only below locked ~70% Crust cohort threshold                                              |
| Instantly        | campaigns/copy/membership/suppression/messages                                   | domain/inbox status, warmup/caps, add leads to fixed step copy, stop, replies/bounces/unsubscribe webhook/reconcile | selected plan supports every required operation and stable IDs/signatures                         |
| HeyReach         | Provena Candidate/message mirror; provider owns manual campaign                  | CSV format, read-only reply poll, match by LinkedIn URL, stop/remove if available                                   | reply-send and reliable stop/remove endpoints; manual fallback documented                         |
| Slack            | Submission/decision/messages                                                     | cards, actions/modals, thread sync, notification                                                                    | two-workspace Connect compatibility gate                                                          |
| OpenAI           | prompt/input/output/approval provenance                                          | Structured Outputs for Brains, strategy, scoring, labels, drafts                                                    | selected model/schema limits, data controls, latency/cost                                         |
| JD extraction    | original URL/text/provenance                                                     | hardened fetch/extract                                                                                              | allowlisted protocols, SSRF/DNS rebinding/redirect/MIME/size handling                             |
| Company research | Company Brain version/sources                                                    | bounded fixed-schema research                                                                                       | provider selection, citations, timeout/error behavior                                             |

Provider capability gates choose adapter configuration, not canonical data shape. The fake adapter must implement the same application port so product development can proceed without an external account.

### Checked JD extraction contract

The checked credentialless adapter accepts public HTTPS Google Docs and generic
HTML, XHTML, or plain-text pages. It revalidates and pins public DNS on every
hop, follows at most five redirects, uses a two-second connection and ten-second
total deadline, limits compressed and decoded content to 2 MiB each, and limits
normalized output to 250,000 Unicode code points. Pull-request tests use only
synthetic responses.

The application-visible failure codes are `invalid_url`,
`blocked_destination`, `redirect_limit`, `timeout`, `http_status`, `too_large`,
`unsupported_mime`, `login_required`, `empty`, and `extraction_failed`. They
contain only a correlation ID and route every operator failure to the paste
fallback. Telemetry records that code plus extractor version, source family, and
coarse duration/size buckets; URLs, hosts, resolved addresses, headers, and
response bodies are forbidden.

## Suppression and send safety

Every outbound provider command performs a fresh database `check_contact_safety` immediately before the provider call, independent of earlier sourcing/publication checks. The result binds Company, Person/contact identifier, Candidacy, provider connection, purpose, and timestamp.

- A failed/unknown check blocks the send; safety fails closed.
- Unsubscribe, Not Interested, manual DNC, and bounce callbacks first create/reconcile suppression/contact state before any future command can claim.
- A provider stop/remove command is enqueued immediately after suppression. Internal blocking does not wait for provider success.
- If HeyReach cannot stop remotely, create a high-priority operator task with the documented manual stop procedure.
- No retry may reuse an old safety approval across a newer suppression event.

### Candidate Import execution

`provena/candidate-import.execute.requested.v1` belongs exclusively to the A5
outbox lane. Its envelope contains import, Company, Role, outbox, correlation,
and causation identifiers only. `execute-candidate-import-v1` registers the
exact committed generation, reloads at most fifty private row revisions, and
resolves and settles those rows inside one sensitive step. Only aggregate
counts cross the step result; names, LinkedIn URLs, profile evidence, provider
request IDs, cursors, and lookup receipts do not enter Inngest history or logs.

Name-and-Company lookup is the only shaped provider operation in A5-11:
structured Search, `limit: 2`, professional fields only, and at most 60
milli-credits. Production composition selects the reviewed bounded adapter only with
`A5_SOURCING_SEARCH_ENABLED=1` and the workflows Crust key. Admission commits
one exact row-revision calling attempt before HTTP, shares Search/token gates,
and retains measured billing/cooldown or unknown liability. URL-only work emits
a durable zero-dispatch `/person/enrich` blocker because that endpoint's total
cardinality/cost contract is not proven. A retry re-enters only an unsettled
successor row revision; it cannot overwrite a successful profile reference or
grant more than the one server-priced replacement generation.

Once at least one row settles with accepted evidence, the worker calls the same
safe-surface command and persisted evaluation-delivery fanout used by Search.
The evaluator and Run reconciliation remain separate fenced functions. A
partially failed import therefore preserves and scores successful rows while
leaving exact failed rows repairable through reload.

## Reconciliation

Callbacks improve latency but are not trusted as complete. Reconciliation functions store cursors in PostgreSQL and initial schedules are:

| Provider/state                                     | Interval   | Lookback/repair behavior                                     |
| -------------------------------------------------- | ---------- | ------------------------------------------------------------ |
| Instantly replies/bounces/unsubscribes/send status | 5 minutes  | overlap last 15 minutes; dedupe external IDs                 |
| Instantly warmup/inbox/domain state                | 15 minutes | full active-inbox refresh daily                              |
| HeyReach replies                                   | 5 minutes  | overlap last 30 minutes; unmatched queue                     |
| Slack pending card/thread state                    | 10 minutes | pending submissions and recent threads; no pipeline scraping |
| Outbox/inbox expired leases                        | 1 minute   | reclaim eligible work                                        |
| Storage orphan artifacts                           | daily      | quarantine/retention policy                                  |
| Cross-table consistency                            | hourly     | current projection vs latest event/decision/suppression      |

A cursor advances only after the page is durably normalized. Partial failures leave the cursor at the last complete point. Provider timestamps and Provena receipt timestamps are both stored.

## Workflow testing

Required deterministic tests:

- Zod rejects PII fields and unknown event versions;
- function registry contains every exported function exactly once;
- retries do not duplicate provider effects or business events;
- lost immediate outbox wake recovers on the scheduled sweep;
- crash after event send/before publication mark is semantically idempotent;
- expired leases are reclaimed and stale claim tokens cannot finalize;
- provider `429`, auth failure, malformed payload, timeout, and permanent rejection map correctly;
- suppression added between publication and send blocks the provider call;
- duplicate/out-of-order webhook and polling observations converge;
- bulk concurrency cannot starve an interactive Slack/Triage event;
- Slack signatures/replay limits and Connect action authorization use committed fixtures;
- logs, traces, Inngest events, step results, and errors pass PII/secret redaction tests.

## Feature integration acceptance checklist

Apply the relevant items only when a full-stack feature introduces the named
integration behavior:

- the workflow app registers locally at `http://127.0.0.1:3001/api/inngest` and the Dev Server shows the feature's reviewed functions;
- one typed event traverses web command -> committed outbox -> immediate wake -> dispatcher -> consumer -> `job_runs` with one correlation ID;
- disabling the wake still completes through the one-minute sweep;
- all ingress routes verify raw bodies, deduplicate, acknowledge within budget, and normalize asynchronously;
- fake adapters cover success, retry, rate limit, permanent failure, and reconciliation;
- database credentials and provider secrets remain within their deployable/Vault boundaries;
- workload concurrency/retry policies are declared in code and verified in registry tests;
- recovery alerts trigger from synthetic aging/dead-letter rows;
- the Slack Connect compatibility gate passes before any live client;
- every live provider capability gate is recorded without leaking provider-specific state into the domain model.

### A5 workflow acceptance

The A5 provider-free acceptance journey is wired into `pnpm test:integration`
and the production browser suite. It creates a Role, generates durable Search
and scoring work, and resumes from 200 committed evaluations using fresh worker
connections. Its requirement and fault mapping is in
[the A5 acceptance evidence](plans/a5-crustdata-sourcing/acceptance-evidence.md).
This suite uses explicit test-only providers. Actual account acceptance and
hosted activation remain separate A5-15 gates.

### A5 indexed-value preflight and import recovery

`POST /api/internal/strategy-preflight` accepts a shared-service bearer token and a bounded IDs-only request from the authenticated web server. The database rechecks the active Member pair and exact approved Strategy; literals never arrive from the browser. One explicit Member action checks at most five saved categorical values through the documented free autocomplete endpoint, with one five-second HTTP deadline per admitted request, 45 RPM endpoint pacing and the existing global token gate. Field aliases have their own reviewed allowlist. Free-text phrase/negation queries are not whole indexed labels and do not require exhaustive autocomplete proof. Empty/short suggestions remain unverified; a differing label is a suggestion, never a Strategy rewrite or a candidate count estimate.

`strategy_indexed_value_checks` caches exact/mismatch/unverified vocabulary observations for 24 hours under the provider connection and supported API mapping. Fresh account proof and billing stops are checked independently each time. Routine balance/grant refresh therefore does not prevent a large valid Strategy from completing. Account observation timestamps retain provenance; credential/account replacement requires operator cache invalidation. `strategy_indexed_value_attempts` preserves each claim and bounded observation, so a delayed billed/cooldown receipt still stops the account after cache replacement without validating a stale literal. Both are private default-deny tables with backup coverage. The authoritative Run command compares the exact fresh observation set and freezes it in its immutable envelope; a caller cannot invent or omit categorical checks.

`POST /api/internal/strategy-pool-probe` uses the same bearer and IDs-only request. It selects the Crust adapter only with workflows-only `A4_STRATEGY_POOL_PROBE_ENABLED=1` and the Crust key, independently of Search. The worker reads the exact current Filters V2 version, compiles it for today's UTC date and builds one closed request: `fields: ["crustdata_person_id"]`, `limit: 1`, identity sort and no exclusions. `private.admit_strategy_pool_probe` returns a fresh 24-hour cached total for the same exact request hash, or takes the shared Search endpoint permit and token gate with fresh account proof and no billing stop, and commits an `app.strategy_pool_probes` row plus a `strategy_probe` attempt (cardinality 1, 30 milli-credits) in `calling` before HTTP. `private.settle_strategy_pool_probe` accepts evidence only for that fence, keeps only `total_count` and usage, releases its own permit, applies cooldown and latches a billing stop above the ceiling. An expired calling fence becomes unknown liability before another probe admits, and a late settlement cannot overwrite it. The probe changes no Strategy, starts no Run and stores no profile.

A Member resolving an ambiguous import posts only the current row/receipt and selected provider ID. The protected command reloads that exact immutable receipt, refuses a mismatched existing LinkedIn identity, and appends a selected revision. The worker reuses its stored professional profile with zero additional lookup. Ordinary repair rechecks the current repair author's membership rather than requiring a revoked original importer. Durable failed/success/pending totals survive a lost final row acknowledgement. Receipt ordinals include non-dispatched observations; only dispatched attempts consume the two-call lifetime budget. URL-only lookup remains a zero-dispatch release blocker. These operations add no Inngest event or function and widen no B-owned contact/publication/sending lane.

M15 separately pins full-schema expansion/feedback prompt V2, complete-envelope pricing and one invocation per AI run. The expansion replacement command allows only one explicitly priced generation-2 successor, preserves the original AI run/reservation and rejects stale original main/failure events even if correlation IDs are reused. See the [account acceptance packet](plans/a5-crustdata-sourcing/canary-and-activation.md) for remaining actual-account and hosted gates.

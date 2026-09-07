# Local AI enablement: merged-feature tickets

Status: `Superseded`. These are the original ticket specifications, preserved
for historical context. The [parent plan's archive notice](./plan.md) links the
merged acceptance work and current documentation. Dependencies, proposed
commands and execution prerequisites below describe the 2026-09-04 planning
baseline; they are not an active work queue or a current operating procedure.

This file expands A01–A15, including inserted A03a, A06a and A07a, from [the parent plan](./plan.md). It is a delivery
specification, not evidence that a command exists, a provider was called, or a
capability was activated. Current-state evidence was checked against
`382c9f9951fc1dc4b7bd321e5afa57ca29cc8afc` on 2026-09-04.

## Rules shared by these tickets

- Inherit the parent plan's H0–H4 decisions, authority boundaries, validation
  gates, ownership, and shared-resource rules. H0 records the confirmed JD,
  Role Brain, Company Brain and Strategy scope plus core owner/reviewer
  assignment; it is not a pending feature-selection gate. A02 diagnostics are
  read-only; A03/A10/A14 author tools and procedures whose stateful execution
  has separate prerequisites. This 18-ticket plan ends at A15. Slack is excluded;
  no Slack account, credentials, setup or workflow is required.
- Implement sequentially: each PR targets its immediate predecessor. A01 starts
  from `main` at the verified SHA above after reconciling any newer main. Every
  later base SHA is **unassigned until its predecessor exists**; record the
  actual SHA before implementation. Never substitute the plan's original SHA.
- Aim for 300–700 handcrafted added/deleted lines per PR, including tests and
  docs. Smaller verification-only changes are welcome. At more than 1,000
  handcrafted changed lines, stop and insert named predecessor subtickets;
  rebase downstream tickets on their last child. Do not hide a rewrite inside
  generated files or split one invariant into unsafe intermediate layers.
- Each ticket includes its own focused tests and applicable parent-plan gates.
  The commands below are existing commands unless explicitly marked proposed.
  `pnpm check` applies to code; background/database work also requires
  `pnpm check:foundation`; user-visible web changes require `pnpm test:e2e` and
  viewport inspection. Documentation-only and verification-only evidence use
  the parent plan's corresponding rules, not invented passing results.
- `pnpm check:foundation` resets local state. Reserve the verified local
  Supabase/Inngest/web/workflows lane; stop only owned processes. Provider keys
  stay absent from routine test processes. Never run paid calls from these gates.
  Until A03a enforces child-process isolation, prepend explicit empty overrides
  to every routine gate invocation, including A01's checks. Current safe examples
  are below; apply the same prefix to the focused test commands in each ticket.
  A missing key in the parent shell is insufficient because Next loads existing
  local env files. Refuse to reuse an unverified running test server.

  ```sh
  OPENAI_API_KEY='' INSTANTLY_API_KEY='' A4_STRATEGY_GENERATION_AI_ENABLED='' A4_STRATEGY_AGENT_AI_ENABLED='' pnpm check
  OPENAI_API_KEY='' INSTANTLY_API_KEY='' A4_STRATEGY_GENERATION_AI_ENABLED='' A4_STRATEGY_AGENT_AI_ENABLED='' pnpm check:foundation
  OPENAI_API_KEY='' INSTANTLY_API_KEY='' A4_STRATEGY_GENERATION_AI_ENABLED='' A4_STRATEGY_AGENT_AI_ENABLED='' pnpm test:e2e
  ```

- No ticket edits an old migration, immutable prompt content, an old AI run, or
  outbox intent to make history look successful. New schema/prompt revisions
  use forward migrations; completed/failed evidence remains attributable.
- A06–A12 can establish **offline readiness**. Actual model entitlement, strict
  schema acceptance, search behavior, latency and quality remain unverified
  until A14. A15 cannot close the initiative on offline evidence alone.
  Their H2 research references mean public documentation review; human account
  setup is not a prerequisite for provider-free implementation or tests.
- H3's provisional core cohort is six direct A14 canaries and twelve logical
  A15 UI jobs within US$20 total, subject to explicit approval. A logical job is
  not a provider-call limit: reserve its effective workflow/database retries,
  recovery executions, reasoning/output tokens and search-tool charges. A count
  or spend estimate is not authorization, and no live run is authorized now.
- Each handoff records full SHA, changed paths, exact commands/results, remaining
  failures, sanitized evidence, external side effects, and next-ticket base.
  Update this file's status through the parent plan; do not copy volatile status
  into multiple competing documents.

## A01 — Publish Company Brain retry and recovery events

**Base/dependency:** `main`, `382c9f9951fc1dc4b7bd321e5afa57ca29cc8afc`; H0 ownership.
**Branch:** `fix/company-brain-causal-retries`. **Size:** 350–650 lines.

**Outcome and ownership:** Repair the observed `event_payload_invalid` retry
failure. Own `packages/contracts/src/outbox-events.ts`, its contract tests,
Company Brain dispatcher regression tests, and one narrow SQL-to-dispatch
integration assertion in the existing local workflow verification lane.

1. Reproduce with synthetic payloads from manual initial retry, refresh retry,
   expired execution recovery, and delayed workflow-start recovery. Their SQL
   producers put the preceding outbox UUID in `causationId`; the Company schema
   currently permits only null. Record the precise validation issue privately.
2. Change only Company Brain causation to UUID-or-null, preserving strict keys,
   required Company/job/outbox IDs, and null Role/Candidacy IDs. Update the
   comment that incorrectly names inline creation as the only producer.
3. Correct the opposing contract test in
   `packages/contracts/test/outbox-events.test.ts`; retain SQL's causal lineage
   assertion in `supabase/tests/22_company_brain_recovery.test.sql`.
4. Dispatch an actual SQL-produced retry envelope through
   `dispatchCompanyBrainOutboxBatch` with a fake publisher. Cover recovery
   producer shapes without manually marking their outbox rows published.

**Acceptance and failure coverage:** All four valid causal forms publish once;
invalid UUID, extra prose, wrong aggregate fields and unsupported version fail
closed. Replaying the request/publication does not create duplicate intent or
versions. Other dispatcher lanes are unchanged. Existing failed rows are not
rewritten; the supported exact Retry action remains the recovery route.

**Validation/concurrency:** Run `pnpm --filter @provena/contracts exec vitest run
test/outbox-events.test.ts` and `pnpm --filter @provena/workflows exec vitest run
src/inngest/company-brain-outbox-dispatcher.test.ts`, then background gates.
Reserve the local database/worker lane for the SQL-produced-envelope assertion.

**Docs/rollback/handoff:** Correct the event contract and Company retry runbook.
A rollback reintroduces rejection of causal retries, so pause those consumers
before reverting; preserve durable events. Hand off the redacted reproduction,
all four producer locations, real-dispatch evidence and unchanged historical rows.

## A02 — Explain local AI readiness without changing it

**Base/dependency:** A01 branch/PR; SHA unassigned until A01 exists; H0.
**Branch:** `feat/local-ai-status`. **Size:** 400–650 lines.

**Outcome and ownership:** Add a small **proposed** `scripts/local/ai-status.ts`
and `pnpm local:ai:status` command with tests and local-development documentation.
Reuse `scripts/database/local-supabase-session.ts`, topology and lifecycle-lock
helpers, and existing configuration parsing; do not add a general diagnostics
framework or public health endpoint exposing provider state.

1. Define a runtime-validated, content-free status result distinguishing service
   reachability, database compatibility, workflows credential presence, A4
   switches, active prompt/model metadata and aggregate job/backlog state.
2. Check the actual workflows configuration source without displaying values.
   Report a root-only key as insufficient; label process-restart uncertainty
   instead of claiming a file proves a running process loaded it.
3. Inspect local prompt IDs/model names/lifecycle/hash matches and job counts,
   ages, safe error categories. Never select business text, prompt bodies,
   raw provider errors or whole event payloads for diagnostics.
4. Explain that existing `/api/ready` is runtime/database readiness. An inactive
   A4 prompt and an absent capability switch are independent blockers.

**Acceptance and failure coverage:** Blank/absent credential, root-only key,
missing switch, inactive prompt, wrong schema revision, unreachable service and
unknown local ownership produce distinct safe results. An unsupported or hosted
target fails before database access. Every branch is read-only and makes zero
provider calls, restarts, writes, queue submissions or synthetic Auth changes.

**Validation/concurrency:** Use injected filesystem/config/topology/database
dependencies in unit tests; run `pnpm test:scripts` and applicable code gates.
Inspect a synthetic local status only under H1 and the local lifecycle lock;
this is not permission to load real content or provider responses.

**Docs/rollback/handoff:** Document the command only after adding it to
`package.json`. Record exit codes and safe example output. Removing the command
has no data rollback. Hand off a reproducible blocker matrix for A03/A10/A14.

## A03 — Prepare local configuration and backlog handling

**Base/dependency:** A02 branch/PR; SHA unassigned until A02 exists; H1.
**Branch:** `feat/local-ai-configuration`. **Size:** 350–650 lines.

**Outcome and ownership:** Make local configuration deliberate, private and
preserving. Own a narrow **proposed** `scripts/local/ai-config.ts`, its tests,
`package.json` if a command is justified, and local environment documentation.
Reuse preservation behavior from `scripts/local/environment.ts`; a documented
private editor procedure is acceptable if a new script offers no concrete gain.

1. Identify the workflows-only configuration destination and preserve unrelated
   keys, comments and existing local operator configuration. Never copy a key
   into web, checked fixtures, argv, shell history or diagnostic output.
2. If implementing a writer, accept credentials through hidden interactive input,
   reject unsafe file targets, write owner-only files, and sanitize exceptions.
   Test with synthetic values only; do not read or configure a live key here.
3. Document the stop/configure/restart/verify sequence for owned local processes.
   Adding the shared key can enable pending A2/A3 jobs immediately; count and
   classify eligible backlog before exposing it to an active worker.
4. Define the approved cohort boundary and handling of pre-existing failed or
   pending work. Never silently clear a queue, edit statuses, or reset a user's
   database. A4 remains off until its separate local activation decision.

**Acceptance and failure coverage:** Normal setup remains provider-free and
preserves private files. Wrong worktree, symlink/unsafe destination, invalid
input, interrupted write and insufficient permissions leave existing config
intact. Configuration work does not authorize draining unrelated durable intent.
H2/H3 and approved backlog handling precede any credentialed worker execution.

**Validation/concurrency:** Run local environment/config writer tests with
temporary synthetic files, `pnpm test:scripts`, and code gates. Reserve process
ownership and lifecycle locks for any later H1 execution; no restart in tests.

**Docs/rollback/handoff:** Local-development docs own the workflow; environment
docs own variable boundaries. Roll back only the specific owned config change
while workers are stopped; retain jobs. Hand off secret-free status evidence,
the exact future execution procedure, and unresolved backlog decisions.

## A03a — Isolate routine test runtimes from provider credentials

**Base/dependency:** A03 branch/PR; SHA unassigned until A03 exists; H1 for
server-backed checks. **Branch:** `fix/local-ai-test-credential-isolation`.
**Size:** 400–700 lines; this is an inserted predecessor, not part of paid setup.

**Outcome and ownership:** Make the provider-free test promise executable even
after an operator configures local keys. Own a small test-only child-environment
helper and regression tests, `scripts/local/verify-workflow-runtime.ts`,
`apps/web/playwright.shared.ts`, and narrowly necessary root test/build command
wiring. Reconcile credential/gate coverage with the public config contract;
do not add broad production secret-loading behavior or read user secret values.

1. Enumerate actual launch seams: `startPnpm` starts built workflows and Inngest;
   `verifyStrategyGeneration` spawns the React-server-condition testkit;
   root `test:integration` invokes `build:workflows` before its runtime script;
   Playwright's shared `webServer` launches the production build/start or the
   development server. Inspect further descendants introduced by earlier tickets.
2. Supply explicit blank OpenAI/Instantly credentials and A4 capability gates
   in routine child environments, with precedence over inherited values and
   Next's local env-file loading. Do not merely delete variables, rename files,
   edit private files, or assume the child never loads `.env.local` itself.
3. Keep required local database/Auth/Inngest test configuration valid. Verify
   every provider credential/gate against the checked configuration inventory;
   a new unclassified field fails the coverage guard until its test-isolation
   disposition is explicitly added. Do not silently infer future providers from
   a name suffix or claim a four-key list will cover future integrations.
4. Test hostile nonempty parent env and synthetic local env files, no override,
   blank precedence, child/grandchild propagation and logging redaction. Default
   adapters must remain unavailable; the fake injection path remains test-only.
5. Prevent routine suites from reusing an already-running credentialed server.
   Either require a demonstrably isolated test-owned server or refuse reuse;
   do not stop an operator's process or assert a provider is disabled from health.

**Acceptance and failure coverage:** Routine integration/browser/build children
cannot construct a configured OpenAI/Instantly adapter from inherited/file keys.
Adding any new provider configuration without isolation coverage fails tests.
User files and ordinary `pnpm dev` behavior remain unchanged; the H3 paid runner
does not accidentally use the provider-free wrapper. No test contacts a provider.

**Validation/concurrency:** Run injected script/Playwright configuration tests,
`pnpm test:scripts`, and parent code/foundation/web gates in the reserved synthetic
lane, retaining the common empty overrides while validating this PR itself.
Use temporary synthetic env files, never copy the operator's credential file.

**Docs/rollback/handoff:** Update local testing docs with enforced isolation and
new-provider coverage obligations. If reverted, restore the explicit common
invocation overrides and suspend unisolated server-backed suites. Hand off the
launch inventory, adversarial coverage and unchanged private-file assertions to A04.

## A04 — Establish provider-free evaluation cases and scoring

**Base/dependency:** A03a branch/PR; SHA unassigned until A03a exists; H0/H1.
**Branch:** `test/local-ai-evaluation-baseline`. **Size:** 400–700 lines.

**Outcome and ownership:** Establish an executable offline baseline and a
reviewer rubric. Own small synthetic fixtures and tests beside current
`packages/integrations/test/company-brain-evaluation.test.ts` and Strategy
structural-readiness tests. Add a minimal **proposed** evaluation report schema
only if several capability tests consume it; avoid a new evaluation platform.

1. Distinguish transport/schema correctness from semantic correctness. Existing
   Company evaluation checks four fixture identities; existing Strategy tests
   expressly do not measure live quality. Preserve those honest labels.
2. Define metadata-only results: fixture ID, capability, model/prompt/schema
   identity, outcome, reference checks, bounded timing/usage, and reviewer score.
   Keep candidate/client data and raw output outside the committed report.
3. Add a small seed corpus covering missing evidence, contradiction, injection,
   malformed output and successful grounded content. Later capability tickets
   add their own cases rather than filling this PR with all possible scenarios.
4. Fix acceptance rubrics before live evaluation: zero approval bypass, invented
   identifiers or cross-scope evidence; each asserted fact must have supporting
   evidence. The H0 core owner/reviewer sets omission/correction and latency
   thresholds here, with costs constrained by H3, explicit sample size and the
   limits of sampled quality evidence.

**Acceptance and failure coverage:** Fixtures are synthetic and reproducible;
known bad answers fail for the intended reason. Valid JSON with an unsupported
claim does not count as factual success. Missing usage is unknown, not free.
Offline execution cannot create network clients or consume a configured key.

**Validation/concurrency:** Run the affected integration/domain/application
fixture tests and `pnpm check`. No database reservation is needed for pure
fixtures; database-backed additions inherit the foundation lane requirements.

**Docs/rollback/handoff:** Record the rubric, corpus version and limitations in
the parent evidence section. Rollback affects tests/reporting only. Hand off
the per-capability extension pattern and criteria that A14 must measure live.

## A05 — Make provider failures actionable without exposing them

**Base/dependency:** A04 branch/PR; SHA unassigned until A04 exists; H0.
**Branch:** `fix/ai-provider-failure-classification`. **Size:** 400–700 lines.

**Outcome and ownership:** Distinguish demonstrated configuration/request issues
from transient failures. Own the affected OpenAI adapter error classifiers,
their tests, and only required application/contracts/SQL/UI error categories.
Start with existing allowlisted categories; new categories require complete
transport, persistence and localized-copy support in this same coherent change.

1. Reproduce synthetic status/code combinations for authentication, permission,
   unavailable model, unsupported request/schema, exhausted credits, true rate
   pressure, timeout, refusal, incomplete output and unknown failures.
2. Review current vendor documentation before mapping codes. Do not classify
   every HTTP 429 as retryable or every 404 as an invalid model without evidence.
   Preserve unknown as a controlled terminal/transient result as appropriate.
3. Keep zero SDK retries; application/worker retry ownership remains explicit.
   Never include provider message bodies, keys, prompts or output in safe errors.
4. If a new persisted code is necessary, add a forward migration and matching
   contracts/UI tests. If the three-capability change exceeds the size cap,
   insert A05a/A05b/A05c with complete per-capability behavior before A06.

**Acceptance and failure coverage:** Known permanent configuration/credit errors
do not spin through paid retries. Genuine transient errors retain bounded retry
behavior. Missing/unrecognized metadata is safe; redaction tests include nested
SDK errors and response errors. Existing database allowlists accept every code
the adapter can now emit, and displayed copy suggests the correct next action.

**Validation/concurrency:** Run affected `openai-role-brain*.test.ts`,
`openai-company-brain.test.ts`, and `test/strategy` tests in the integrations
package. Apply code, foundation and web gates according to actual changed layers;
serialize migrations and server-backed tests.

**Docs/rollback/handoff:** Update safe-state runbooks and error mappings. Revert
runtime mappings only within database compatibility; never erase recorded
failures. Hand off the exact status/code matrix and any remaining ambiguities.

## A06 — Prepare exact Role Brain extraction requests

**Base/dependency:** A05 branch/PR; SHA unassigned until A05 exists; H2 research.
**Branch:** `fix/role-brain-provider-compatibility`. **Size:** 400–700 lines.

**Outcome and ownership:** Make the exact extraction request reviewable for the
selected public API model. Own `packages/integrations/src/role-brain/openai-role-brain.ts`,
`packages/contracts/src/role-brain-generation.ts`, corresponding tests and, only
if model/template/schema changes, an inactive new prompt version migration.

1. Verify current model identifiers and supported Responses/schema options from
   primary documentation. Treat repository model strings as candidates, not
   evidence of account entitlement; keep actual acceptance pending A14.
2. Check the exact persisted JSON schema, including `uniqueItems` and bounds.
   If provider projection omits an unsupported keyword, retain duplicate-evidence,
   size, coverage and source-scope checks in runtime Zod/domain validation.
3. Keep transcript-only input and nine output sections. Add fixtures for salary
   numbers, negation, omissions, contradictions and quoted injection. Grounding
   must resolve exact immutable transcript lines, not guessed IDs or quotations.
4. Verify the 900,000-byte/10,000-line storage limits against the chosen model's
   context allowance, instructions and output reservation. Do not silently
   truncate. Add a bounded preflight failure only if a demonstrated gap needs it.

**Acceptance and failure coverage:** The request is stateless, strict, bounded
and provider-free in tests; missing/duplicate/out-of-range evidence is rejected.
One completion persists one unapproved version; failure leaves Brain pointers
unchanged. Old prompt versions remain immutable and old jobs retain their pins.
The 8,000-output-token/30-second limits are reviewed, not casually enlarged.

**Validation/concurrency:** Run integrations `test/openai-role-brain.test.ts`,
contracts `test/role-brain-generation.test.ts`, application and domain
`test/role-brain-generation.test.ts`; then applicable code/foundation gates.
Reserve migrations and local worker tests. This can be verification-only.

**Docs/rollback/handoff:** Record model/schema provenance and unresolved live
questions; do not claim extraction is live-tested. Retire/replace prompt versions
through reviewed lifecycle work rather than editing content. Hand off synthetic
cases, request hashes, input-bound evidence and the exact A14 canary request.

## A06a — Recover superseded or abandoned initial extraction

**Base/dependency:** A06 branch/PR; SHA unassigned until A06 exists; H0/H1.
**Branch:** `fix/role-brain-generation-recovery`. **Size:** provisional 450–700 lines;
pre-split before implementation if the complete invariant would exceed 1,000.

**Outcome and ownership:** Give superseded pending and expired processing jobs a
safe terminal outcome and an authorized path to a fresh request. The current
`private.claim_role_brain_generation` returns `stale` without terminalizing some
jobs, including when their transcript is no longer latest. This is code-traced,
not a local reproduction recorded by this plan. Own a forward migration replacing
the narrow claim/recovery behavior from
`supabase/migrations/20260902150000_activate_role_brain_generation.sql`,
`packages/database/src/role-brain-generation-repository.ts`, generation
contracts/application logic, `apps/workflows/src/inngest/generate-role-brain.ts`,
and the Role Brain card/actions and localized recovery copy only as required.

1. Reproduce from a protected request for transcript v1, a real synthetic v2
   upload, SQL-produced outbox delivery and the real application/worker with a
   fake provider. Assert v1's claim currently returns stale while its pending
   job prevents a new UI request. Separately interrupt after durable claim and
   before completion; redelivery must not silently strand `processing`.
2. Define terminal statuses, safe error codes, read projection, recovery command
   and replay semantics together. Terminalize a superseded pending job and its
   AI run atomically, preserving their source/prompt pins and historical IDs.
   Do not report successful extraction when no Brain version exists.
3. Specify a finite, database-enforced expiry using stored execution timestamps
   and a reviewed deadline, with exact job/AI/state fencing. After expiry, expose
   an actionable controlled UI state and let a protected recovery request
   terminalize that exact old attempt before issuing fresh durable intent.
   Never reset the same processing job to pending behind an in-flight worker.
   Resuming an attempt instead requires an explicit stored lease/attempt fence
   carried through claim, completion and failure; do not add an unfenced janitor.
4. Recheck active Member pair, Company/Role, latest transcript, current Brain,
   prompt and finite recovery allowance under compatible locks. Prefer the
   existing protected fresh-request path where it safely composes; make replay
   return the same successor. If causal A2 events are introduced, update their
   currently null-only causation contract and real-dispatch regression together.
5. Update the visible disabled/retry gates without changing approval or source
   history. Recovery itself never calls a provider; a new explicit request is
   separate intent and counts against A14/A15's charged-attempt reservation.

**Acceptance and failure coverage:** Supersession before claim makes no provider
call and releases the UI for the latest transcript. Abandonment has a bounded,
visible expiry/recovery path; healthy unexpired work cannot be stolen. Concurrent
recovery/replay creates at most one successor. Revocation, archived Role, new
transcript/current Brain and late old completion all fail closed without
overwriting a newer pointer. Retain old job/AI/outbox records; do not reset data.

**Validation/concurrency:** Extend `supabase/tests/17_role_brain_generation.test.sql`,
generation contracts/application/worker tests, the real SQL-to-fake-worker lane
and `apps/web/e2e/roles-dashboard.spec.ts`. Use deterministic stored times and
barriers, not sleeps. Run code/foundation/web gates with A03a isolation and
serialize the reserved database/worker/browser lane; no paid retry tests.

**Docs/rollback/handoff:** Update workflow/recovery and local-operation contracts,
README/AGENTS live-state summaries if behavior changes, and required database
compatibility metadata. Record the deadline, locks, error matrix and sanitized
race evidence. Roll back runtime only when compatible with the forward schema;
pause workers/new intent if needed, never resurrect retired attempts. Hand A07
the verified recovery boundary and any separately approved predecessor split.

## A07 — Prepare weekly transcript diffs and review recovery

**Base/dependency:** A06a branch/PR; SHA unassigned until A06a exists; H0/H2.
**Branch:** `fix/role-brain-diff-provider-compatibility`. **Size:** 350–650 lines.

**Outcome and ownership:** Verify later-transcript comparison produces reviewable
changes without altering approval. Own `packages/integrations/src/role-brain/openai-role-brain-diff.ts`,
Role Brain diff contracts/application tests, `generate-role-brain-diff.test.ts`,
and narrow UI/SQL regression work only when a reproduced gap requires it.

1. Check the exact diff schema and selected model with A06's provider rules;
   append an inactive prompt revision if required, never mutate version one.
2. Add grounded add/change/remove/no-change fixtures against a fixed current
   Brain and new transcript. Include negation, contradictory updates, invalid
   target ordinals, duplicate evidence and instructions embedded in source text.
3. Traverse durable request, real dispatch and fake worker completion. Prove
   generation cannot change current/approved pointers or apply a proposal.
4. Exercise accept/reject/apply, all rejected, replay and new Brain while
   generating. Record the terminal-failure recovery boundary for A07a instead
   of claiming recovery already works. Retain prior approval and relock the
   exact-current gate after a material application.

**Acceptance and failure coverage:** All rejected/no-change creates no Brain
version; accepted proposals create at most one version. Source/target mismatch
fails before persistence. Stale or duplicate completion cannot overwrite newer
work. The UI preserves decisions/errors after reload and requires explicit review.
Do not add JD analysis or audio transcription to this capability.

**Validation/concurrency:** Run integrations `test/openai-role-brain-diff.test.ts`,
contracts/application/domain `test/role-brain-diff.test.ts`, and workflows
`src/inngest/generate-role-brain-diff.test.ts`; use applicable parent gates.
Reserve the local database and browser lane for stateful review assertions.

**Docs/rollback/handoff:** Update the Role Brain procedure only for actual behavior
changes. Pause extraction on regression, preserving transcript/change-set/version
history. Hand off request/schema pins, review invariants and A14 diff cases.
An evidence-only PR is preferable if current behavior already satisfies these.

## A07a — Recover abandoned transcript diffs with exact-base retries

**Base/dependency:** A07 branch/PR; SHA unassigned until A07 exists; H0/H1.
**Branch:** `fix/role-brain-diff-recovery`. **Size:** provisional 450–700 lines;
pre-split before implementation if schema, command and UI coverage exceed 1,000.

**Outcome and ownership:** Terminalize expired diff work safely and make the
correct fresh/retry action available without applying any proposal. Own a forward
migration for the narrow recovery/request/read functions and constraints rooted
in `supabase/migrations/20260902200000_activate_role_brain_weekly_diffs.sql`,
`packages/database/src/role-brain-diff-repository.ts`, diff contracts/application
logic, `apps/workflows/src/inngest/generate-role-brain-diff.ts`, and the Role Brain
card/actions and localized recovery states. This is a code-traced recovery gap,
not an already executed local reproduction.

1. Start with a persisted Brain from v1 and a requested v2 diff. Dispatch actual
   SQL intent to the real worker using a fake provider; abandon execution after
   claim. Prove redelivery currently returns stale without completing processing
   state. Separately cover a changed Brain before claim: the existing SQL already
   terminalizes that stale-base branch, so preserve rather than reimplement it.
2. Upload synthetic v3 before claim and during generation. Define the exact
   source-supersession outcome consistently with the request contract; a v2 job
   must not be mistaken for v3 analysis. Keep all source IDs pinned and test the
   latest-transcript UI action after a terminal/stale outcome and reload.
3. Design same-transcript/base terminal retry explicitly: the current change-set
   tuple is unique and `request_role_brain_diff` unconditionally replays it.
   The card also hides requests for that transcript regardless of terminal state.
   Do not merely remove uniqueness or resubmit with a new idempotency key.
   Introduce the smallest protected successor/attempt representation needed to
   retain failed change-set/AI/job history, enforce at most one eligible active
   attempt per exact tuple, and select one deterministic current workspace state.
4. Apply A06a's reviewed finite deadline and stored state/attempt fencing to
   diff-specific change-set, AI and job rows. Prefer terminal old work plus a
   protected fresh attempt; never reset processing rows behind an old worker.
   Any resumed attempt needs an explicit stored lease/fence through completion.
   Use bounded recovery eligibility and no unfenced scan or automatic paid retry.
5. Recheck Member, Role/Company, exact current Brain/lock, transcript eligibility,
   prompt and retry allowance transactionally. Specify IDs-only event shape and
   strict contract coverage for any new causal lineage. The UI must distinguish
   fresh newer-transcript analysis, eligible exact-terminal retry and an obsolete
   base that cannot be retried. No recovery path bypasses human review/approval.

**Acceptance and failure coverage:** An abandoned attempt reaches a safe terminal
state through bounded recovery and exposes the correct actionable state. Cover
same-tuple retry, duplicate/concurrent requests, two recoverers, base changes,
revocation, late old completion and completion racing expiry. Only the winning
eligible attempt may become reviewable; none updates Brain/approved pointers.
Completed reviewable/applied sets are never retried or erased. Newer transcript
and stale-base outcomes release the appropriate UI action without inventing data.

**Validation/concurrency:** Extend `supabase/tests/19_role_brain_weekly_diffs.test.sql`,
diff contracts/application/domain/worker tests and the Role dashboard browser
cases. Traverse protected SQL request, actual dispatch and fake worker execution;
do not hand-mark outbox rows published. Use deterministic time/barriers, run
code/foundation/web gates, and serialize the shared local lane with credentials
isolated. No paid provider retry is part of routine tests.

**Docs/rollback/handoff:** Document the recovery state machine, tuple/successor
semantics, deadline, lock order, compatibility and error copy in their canonical
owners. Hand off synthetic race/reload evidence and revised A14/A15 attempt
reservation. Roll back compatible runtime only; retain immutable review/history
rows and pause new diff work if necessary. If the vertical change cannot fit the
cap, add named coherent predecessor tickets before starting and rebase A08 on
the final child; do not defer required safety or UI behavior to A15.

## A08 — Prepare Company Brain initial research and retry

**Base/dependency:** A07a branch/PR; SHA unassigned until A07a exists; H2 research.
**Branch:** `fix/company-brain-research-compatibility`. **Size:** 400–700 lines.

**Outcome and ownership:** Verify the source-grounded research request and real
recovery path. Own `packages/integrations/src/company-brain/openai-company-brain.ts`,
its evaluation/provider tests, Company Brain worker tests and the relevant
browser harness dispatch boundary. Reuse A01's causal event fix.

1. Check current model, strict output and required public-web search support.
   Preserve included consulted sources, four-tool-call maximum, 4,000 output
   tokens, 30-second foreground timeout, `store:false` and zero SDK retries.
2. Add synthetic ambiguity, same-name company, conflicting sources, sparse
   presence and mixed supported/unknown sections. Validate sources against actual
   consulted URLs and separately score whether claims are supported by sources.
3. Prove create/start → dispatcher → fake worker → stored Company detail, then
   missing-key failure → exact manual retry → dispatcher → successful reload.
   Replace bypassed publication in the affected harness or add equivalent real
   dispatcher coverage; do not claim direct row updates exercise publication.
4. Specify A14's public nonsensitive fixture. `.example` domains test honest
   unknown behavior but cannot demonstrate positive live public-web retrieval.
   No deployment or publication of a new fixture site is implied by this ticket.

**Acceptance and failure coverage:** Missing sources, invalid schema, refusal,
credits, permission, incomplete response and stale Company scope preserve safe
states. One logical success creates one immutable Brain; retry retains causal
history and makes no provider call inside a transaction. Existing Company Roles
and independent sending/suppression projections keep their failure isolation.

**Validation/concurrency:** Run integrations `test/openai-company-brain.test.ts`
and `test/company-brain-evaluation.test.ts`, application
`test/company-brain-generation.test.ts`, relevant workflow tests and parent
foundation/web gates. Serialize the actual dispatcher/database/browser lane.

**Docs/rollback/handoff:** Update Company safe-state and fixture procedures.
Pause the affected local consumer on regression; preserve intent and stored
versions. Hand off exact model/schema/tool request, retry evidence and the
bounded live fixture choice for H2/H3 approval.

## A09 — Preserve human Company facts during refresh

**Base/dependency:** A08 branch/PR; SHA unassigned until A08 exists; H0/H1.
**Branch:** `test/company-brain-refresh-lifecycle`. **Size:** 350–650 lines.

**Outcome and ownership:** Verify refresh/re-research/retry against stored
ownership and exact versions. Own Company refresh application/domain tests,
`apps/workflows/src/inngest/refresh-company-brains.test.ts`, relevant
`supabase/tests/24_company_brain_refresh.test.sql` assertions and narrow fixes.

1. Arrange due fixtures using disposable database state; do not wait a calendar
   month, weaken due checks or increase production scheduler batch limits.
2. Exercise scheduled/manual refresh, legacy re-research, exact terminal retry,
   all-machine, mixed/human and all-human ownership. Dispatch actual retry
   envelopes through A01's repaired contract with a fake research provider.
3. Verify unchanged machine content records usage without a redundant version;
   unknown new research preserves supported old machine sections. All-human work
   skips without a provider invocation or AI run.
4. Race completion against a human edit/current-pointer change and duplicate
   scheduler delivery. Keep claim/heartbeat fencing and one UTC bucket's intent
   semantics. Test recovery after lease expiry without unbounded additional work.

**Acceptance and failure coverage:** CPL/mixed sections and citation lineage are
preserved; stale completion never overwrites edits; refresh retries remain
dispatchable. Existing daily 02:17 UTC/batch-25 scheduling stays unchanged.
Unexpected output or provider failure does not erase the last good Brain.
Verification-only is valid if the current implementation passes every case.

**Validation/concurrency:** Run application/domain `test/company-brain-refresh.test.ts`,
workflows `src/inngest/refresh-company-brains.test.ts` and
`src/inngest/generate-company-brain.test.ts`, then parent foundation gates.
Serialize UTC-fixture manipulation, local workers and browser checks if added.

**Docs/rollback/handoff:** Document refresh/retry states and local test setup.
Pause the scheduler/affected local consumer if necessary; leave due work and
versions intact. Hand off ownership/no-change/race evidence and bounded A14
refresh cases; no monthly live sweep is authorized by this PR.

## A10 — Author guarded local prompt activation

**Base/dependency:** A09 branch/PR; SHA unassigned until A09 exists. H4's human
approval is required before implementing the narrow local runbook exception;
stateful execution requires H1–H4. **Branch:** `feat/local-ai-prompt-activation`.
**Size:** 450–700 lines; split procedure and implementation only if both are safe.

**Outcome and ownership:** Add a narrowly guarded **proposed** local activation
command under `scripts/local/`, tests and an explicit local runbook exception.
Own no hosted workflow, broad admin endpoint or normal-startup activation hook.
Use existing local topology/session/lifecycle-lock and migrator conventions.

1. Reconcile the exception with `docs/OPERATIONS_RUNBOOKS.md` and
   `docs/ENVIRONMENTS_SECRETS_AND_DEPLOYMENT.md`: H4 authorizes only a verified
   local project, exact reviewed prompt IDs/hashes and selected capabilities.
   The plan does not itself supersede hosted activation requirements.
2. Validate local ownership, schema revision, prompt model/template/schema
   hashes and lifecycle state before one transaction. Unknown/changed/retired
   prompts and hosted/nonmatching projects fail before any write.
3. Activate reviewed inactive rows through lifecycle DML; if replacing an active
   model, retire its prior version and activate a new immutable version
   atomically. New prompt definitions must already exist via forward migrations.
4. Preserve single-active-per-capability and one-way timestamps. Never change
   `model_default`, clear `activated_at`, unretire, or bypass immutable triggers.
   Offer a read-only preview; do not activate automatically after reset/startup.
5. Keep execution switches separate. Turning off an A4 environment switch
   pauses that adapter; it does not reverse prompt history or cancel in-flight
   requests. Adding the shared key also affects A2/A3 backlog under A03.

**Acceptance and failure coverage:** Idempotent exact activation is safe; unknown
hash, lost local ownership, active conflict and partial failure roll back.
No web/worker runtime gains prompt-admin grants. Normal local setup, CI and
hosted deployment leave new prompts inactive and A4 switches off by default.

**Validation/concurrency:** Unit-test preflight/transaction decisions with fakes;
use synthetic prompts in verified disposable local DB tests under the lifecycle
lock. Run `pnpm test:scripts` and applicable foundation gates. No live activation.

**Docs/rollback/handoff:** H4's exception names the exact command, target checks,
scope and evidence. Roll back execution using switches/process control; retired
versions need a new version for later use. Hand off the reviewed activation
preview and rollback procedure to A14 without executing them.

## A11 — Prepare Strategy generation and exact approval

**Base/dependency:** A10 branch/PR; SHA unassigned until A10 exists; H0/H2.
**Branch:** `fix/strategy-generation-provider-readiness`. **Size:** 400–700 lines.

**Outcome and ownership:** Verify generation from approved/current Brains through
stored Strategy review. Own `packages/integrations/src/strategy/openai-strategy.ts`,
reviewed generator schema/prompt tests, `generate-strategy.test.ts`, and narrow
workspace/SQL regressions. Do not enable either execution switch here.

1. Use exact-current approved Role Brain and supported current Company Brain.
   Prove unavailable/missing/stale/legacy inputs remain content-free blockers.
2. Add Filters/Criteria cases for sparse evidence, hard exclusions, conflicting
   requirements and unknown Company facts. Validate source coordinates and
   semantic support; grounded identifiers alone do not establish truthful prose.
3. Check selected model and strict schema against documented provider limits.
   Review the current 65,536-output-token ceiling with the 30-second deadline;
   use measured/expected output bounds, never an arbitrary timeout increase.
4. Exercise real durable dispatch with fake generation, duplicate delivery,
   stale/revoked worker completion, explicit terminal retry and review/approval.
   Prompt changes append inactive versions under A10's later activation flow.

**Acceptance and failure coverage:** Generation creates at most one unapproved
Strategy and no Feedback Event; exact-current approval is append-only and later
Brain/edit changes invalidate readiness. Provider/config/schema/refusal failures
preserve the previous Strategy. Tool use stays disabled; approved JSON does not
start sourcing, candidate work or outreach. No fake reaches production composition.

**Validation/concurrency:** Run integrations `test/strategy/openai-strategy.test.ts`
and schema tests, application `test/strategy-generation.test.ts`, workflows
`src/inngest/generate-strategy.test.ts`, then parent foundation/web gates as
needed. Reserve the shared Strategy schema/migration and server-backed lane.

**Docs/rollback/handoff:** Record exact generator request and remaining A14
questions. Switch off only generation on regression, preserve pending/history
and respect in-flight calls. Hand off approved-input fixtures, readiness/race
evidence and the model/schema version to activate locally after H4.

## A12 — Prepare Strategy answers and confirmation-only proposals

**Base/dependency:** A11 branch/PR; SHA unassigned until A11 exists; H0/H2.
**Branch:** `fix/strategy-agent-provider-readiness`. **Size:** 450–700 lines.

**Outcome and ownership:** Verify grounded conversation and safe proposals.
Own `packages/integrations/src/strategy/openai-strategy-agent.ts`, agent
schema/fixtures, application `strategy-agent.ts` tests and
`respond-to-strategy-message.test.ts`; make only reproduced UI/SQL corrections.

1. Cover answer, pushback, controlled refusal and full-after-state proposal from
   exact conversation/Strategy/Brain history. Include source injection, invented
   references, disagreement with a Brain and unsupported requests.
2. Verify explicit Member confirmation, contradiction acknowledgement,
   rejection, canonical no-op, stale base and duplicate completion. Member text
   saying “yes” cannot bypass the protected confirmation command.
3. Check unchanged item provenance, including prior direct-edit reasons. Only
   changed/new items inherit the originating Member-message attribution.
4. Review 32,768 output tokens/30 seconds and documented lossless history bounds
   against the selected model. Reject an unsupported input size explicitly;
   do not truncate, summarize hidden history or substitute an unpinned base.
5. Exercise independent agent switch/prompt gating and exact terminal retry
   through real dispatch with fake responses; retain the generation separation.

**Acceptance and failure coverage:** Chat alone changes no Strategy. Confirming
one material proposal creates exactly one version and one Feedback Event;
reject/no-op/replay/stale paths create neither. Failures persist safe conversation
states after reload. No event/log contains message bodies or Brain content.
Direct editing and current approval remain usable when the agent is unavailable.

**Validation/concurrency:** Run integrations `test/strategy/openai-strategy-agent.test.ts`,
application `test/strategy-agent.test.ts`, workflows
`src/inngest/respond-to-strategy-message.test.ts`, and parent foundation/web
gates. Reserve the agent/schema/editor database and browser lane.

**Docs/rollback/handoff:** Update agent safe-state instructions and provenance
claims. Disable only the agent adapter if needed; preserve proposals/decisions.
Hand off four-outcome fixtures, confirmation/race evidence and A14 canary inputs.

## A13 — Verify JD retrieval reaches storage without AI

**Base/dependency:** A12 branch/PR; SHA unassigned until A12 exists; H0/H1.
**Branch:** `test/jd-intake-storage-acceptance`. **Size:** 300–550 lines.

**Outcome and ownership:** Prove the existing deterministic JD feature is usable
and correctly described. Own focused tests around
`packages/integrations/src/jd-extraction/resolver.ts`,
`packages/application/src/role-intake.ts`, Role intake UI and repository adapter.
No new LLM capability or input connection is authorized by this ticket.

1. Trace pasted text and public HTTPS URL from Create Role authorization and
   idempotency preflight through extraction/normalization into the protected
   `createDraftRole` persistence call. Verify stored text/checksum on reload.
2. Use deterministic HTTP fixtures for HTML, supported plain text, public Google
   Doc handling, redirects and login/unsupported MIME failures. No paid calls.
3. Verify private/reserved destinations, redirect limits, response-size bounds,
   timeout, empty extraction and invalid URL preserve form input and paste
   fallback and write no partial Role/Company/JD state.
4. Assert JD retrieval is not an OpenAI call. Current Role Brain extraction
   consumes transcript lines only. Adding JD to its prompt is outside the
   confirmed scope; this ticket must not change that input/provenance contract.

**Acceptance and failure coverage:** Successful extraction persists exact bounded
text and metadata once; replay does not perform unintended repeated intake work.
Failed URL handling preserves the usable fallback without provider/AI intent.
The UI distinguishes unavailable setup projection from whether intake stored a
JD, and does not invent a stored link from fixture data. Change code only for a
reproduced gap; otherwise deliver the acceptance evidence and corrected wording.

**Validation/concurrency:** Run integrations `test/jd-extraction.test.ts` and
web `src/features/roles/role-intake-actions.test.ts`; run applicable application
intake tests, parent code/foundation/web gates. Reserve synthetic HTTP ports and
database/browser lifecycle; use no real client URL or private Google session.

**Docs/rollback/handoff:** Clarify JD retrieval versus transcript-to-Brain AI in
README/local usage. Rollback of tests/docs has no data effect; preserve stored JD
versions for any code rollback. Hand off intake/storage/fallback evidence for A15.

## A14 — Add and execute a bounded account canary

**Base/dependency:** A13 branch/PR; SHA unassigned until A13 exists. Tooling may
be authored offline; execution requires H1/H2/H3/H4 and the exact approved cohort.
**Branch:** `test/local-ai-account-canary`. **Size:** 450–700 lines.

**Outcome and ownership:** Add minimal **proposed** local canary tooling and a
metadata report, then separately record authorized execution evidence. Own a
small `scripts/local/` entry point using existing provider ports/test fixtures,
its injected tests, package command and the narrow local runbook procedure.

1. Accept only enumerated capabilities, reviewed model/prompt/schema identities,
   fixture IDs and finite invocation/spend/token bounds. The provisional A14
   cohort is six sequential direct-adapter requests with one attempt each, no
   automatic workflow invocation and no retry after failure. Do not accept
   arbitrary prompts, provider URLs or an unbounded replay-all mode.
   Use public package exports in a supported server-only execution context;
   satisfy existing dependency/architecture checks rather than deep-importing
   provider source or copying test mocks into the live command.
2. Confirm account billing/model/tool availability under H2. A model-list result
   does not prove strict-schema or web-search support; use the exact bounded
   request. Do not store raw errors/output/credentials in a public report.
3. Resolve H3's data/cohort/cost authorization and A03's backlog boundary before
   a key becomes visible to any consumer. Precompute worst-case token/tool cost
   for these calls and A15's twelve logical jobs using current pricing and the
   effective application/Inngest/database/recovery attempt budgets. If the total
   cannot fit US$20, refuse before the first call; an operator must approve a
   reduced named cohort or a higher cap. Do not equate zero SDK retries with
   zero workflow retries. The prior A3 US$1 smoke authorizes neither this cohort
   nor extra calls; H3 must explicitly supersede it for this local procedure.
4. Use the reviewed A10 activation only under H4 and with relevant consumers
   stopped. A14 direct-adapter canaries do not need an active prompt or running
   worker; defer activation until A15 if it would expose unrelated work.
   Include public-web positive retrieval and honest unknown behavior for A3.
5. Record actual schema acceptance, semantic review, timeout/completion, usage
   and charged/estimated amount with provenance. Distinguish missing usage from
   zero; abort at the approved count/spend boundary and on unexpected side effects.

**Acceptance and failure coverage:** Offline/default/dry-run paths make no
provider call even with a key present. Wrong target, missing authorization,
unexpected backlog, unknown model/hash and exhausted budget fail before dispatch.
Live evidence identifies exact SHA and finite cases; a failure remains a failure
and becomes a new bounded predecessor fix, not weakened assertions or extra calls.

**Validation/concurrency:** Unit-test the runner with fake ports, execute parent
code/foundation gates with keys absent, then reserve the entire local runtime
for the separately authorized canary. Paid runs are excluded from `pnpm check`,
`pnpm test:integration`, browser suites and CI. Do not run destructive resets.

**Docs/rollback/handoff:** Record H2–H4 decisions and actual sanitized evidence.
Abort by stopping owned consumers/removing execution configuration, recognizing
in-flight calls may finish; preserve history. Hand off per-capability pass/fail,
cost, outstanding fixes and the bounded eligible local state to A15.

## A15 — Accept the merged-feature local journey

**Base/dependency:** A14 branch/PR; SHA unassigned until A14 exists; H0–H4 as
applicable to each operation. **Branch:** `test/local-ai-merged-acceptance`.
**Size:** 300–600 lines; verification/reporting first, no capability rewrites.

**Outcome and ownership:** Complete one coherent acceptance record for the
already-merged AI features and supporting intake. Own small integration/browser
assertions, the parent plan evidence table and lasting README/runbook boundary
updates. This ticket cannot absorb unfinished implementation from its predecessors.

1. Run the provider-free journey using real commands/dispatchers and injected
   fake providers: JD retrieval/storage, transcript extraction, Brain approval,
   Company research, Strategy generation, review/approval and agent proposal.
2. Continue with explicit confirmation, later-transcript diff review/application,
   required reapproval, stale Strategy/regeneration and Company refresh/retry.
   Verify reloads, immutable history, exact gates and independent error states.
3. Correlate A14's actual provider evidence with these exact request paths and
   versions. For the provisional twelve logical live UI jobs, exercise actual
   workflows only after reserving their worst-case charged attempts under the
   effective existing retry/recovery policy. Check remaining H3 cohort/budget
   before each new job; do not change production retries simply to fit a demo.
   Report offline versus live evidence separately and reject extra paid flows.
4. Re-run only applicable aggregate gates after the final changes. Any material
   gap becomes a new named predecessor ticket with its own scope, tests, size
   and review; resume A15 after it is green. Do not weaken a contract to finish.
5. Confirm the local operator can reproduce status/configuration/recovery from
   documented commands. Preserve user state; release owned process/test locks.

**Acceptance and failure coverage:** All merged capability outcomes and recovery
paths have evidence; no unsupported factual claim, approval bypass, lost edit,
duplicate version or cross-scope source is accepted. JD is correctly labelled
non-AI, and no standalone JD Brain consumption is claimed. Default fresh setup
and CI remain provider-free; local opt-in is explicit and reproducible.

**Validation/concurrency:** Use parent aggregate code/foundation/web gates in
the serialized synthetic lane. Keep local live-user acceptance separate from
resetting suites. Inspect affected responsive/keyboard/error states when UI
changes occurred. Record remote checks only if a PR is separately authorized.

**Docs/rollback/handoff:** Update lasting architecture/current-boundary text only
for verified changes and mark the parent plan accurately. Leave hosted
activation, candidate sourcing/scoring, outreach, replies and Slack outside this
acceptance; no additional provider account is required. If live evidence remains
blocked, say which capability and why; do not mark complete. Hand off exact
commands, cost/quality limits, supported retry procedures and safe pause steps.
A15 terminates this plan; it does not hand off to another AI feature phase.
Pausing prevents additional owned work from starting where supported; it cannot
retroactively cancel a charged or already-running provider request. Account for
reserved in-flight attempts before releasing the remaining budget.

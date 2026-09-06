# Make Provena's AI features work locally — implementation plan

Status: `Superseded` — archived on 2026-09-06 against
`1f35a42e5828f2c3fd9f3c048c5b23123102f237`.

This preserves the original planning baseline, not an outstanding implementation
queue. The merged work and permanent documentation now own implementation status
and operating procedures:

- [README](../../../README.md) records the current Role Brain, Company Brain and
  Strategy boundaries, including A14 canaries and A15 live-workflow acceptance.
- [Local development](../../LOCAL_DEVELOPMENT_AND_TESTING.md) owns the checked
  configuration, prompt and canary commands and the recorded account evidence.
- [Operations runbooks](../../OPERATIONS_RUNBOOKS.md) and
  [environment policy](../../ENVIRONMENTS_SECRETS_AND_DEPLOYMENT.md) own current
  execution and activation requirements.
- [Merged A15 PR #285](https://github.com/provena-eng/provena-os/pull/285)
  records the acceptance change and its expanded delivery stack. The
  [stored A15 evidence](../../LOCAL_AI_WORKFLOW_ACCEPTANCE_EVIDENCE.json)
  records the bounded synthetic provider run; later
  [Strategy grounding PR #287](https://github.com/provena-eng/provena-os/pull/287)
  is also present at the archive revision.

The remaining sections and companion files are historical specifications from
2026-09-04. Their draft status, pending gates, proposed commands, cost envelope,
unassigned SHAs and unchecked acceptance boxes describe that baseline only.
They are not current instructions or evidence that the merged work remains
pending. No new provider execution or hosted activation follows from this
archive. This reconciliation does not assert that every original ticket was
delivered unchanged or that every original checkbox has independent evidence.

## Original planning baseline

| Field                    | Value                                                                                                    |
| ------------------------ | -------------------------------------------------------------------------------------------------------- |
| Status                   | `Draft` — implementation and paid execution not authorized by this document                              |
| Owner                    | Proposed: Shivam / Engineer A; assign one stack coordinator, core owner and reviewer at H0               |
| Tracking                 | N/A — plan-local ticket IDs; no GitHub issues or PRs created                                             |
| Target                   | Reproducible local JD ingestion, Role Brain, Company Brain and Strategy                                  |
| Target branch            | `main`, through a strictly sequential stack                                                              |
| Verified repository base | `382c9f9951fc1dc4b7bd321e5afa57ca29cc8afc`                                                               |
| Last verified            | `2026-09-04`                                                                                             |
| Review cadence           | Before each ticket, after a material predecessor rebase, and before every provider activation/evaluation |

## Outcome

An operator can use Provena locally to request AI work, see truthful progress
and failures, review grounded outputs, and reload persisted results. The path
must run through the real product command, PostgreSQL intent, the correct
outbox dispatcher, Inngest, the reviewed provider adapter, fenced completion,
and the protected read/UI. A successful standalone API request is necessary
compatibility evidence, not proof that the feature works.

The user-confirmed scope is limited to **JD ingestion, Role Brain, Company
Brain and Strategy**, using the interfaces already merged. Role Brain includes
initial transcript extraction and later transcript diffs; Company Brain includes
initial public research and refresh; Strategy includes generation and its
conversation/proposal workflow. JD ingestion is deterministic paste/public-URL
retrieval and storage, not a new LLM extractor.

**Slack integration is not implemented and is outside this plan.** There are no
Slack credentials, workspace setup, channel-selection, messaging, approval or
handoff prerequisites. None of the four features may wait for Slack to exist.
This plan also does not add sourcing, candidate analysis, outreach or downstream
automation.

### Read this plan in order

The [PR order](./ticket-order.md) has **18 sequential small tickets**, A01–A15
including the separate A03a, A06a and A07a PRs. **A15 is the final acceptance
ticket**; there are no additional feature phases in this plan.

1. [Human prerequisites](./prerequisites.md): what must happen before coding
   versus before activation or paid testing.
2. [Detailed implementation tickets](./core-tickets.md): all 18 tickets.
3. [Exact PR order and predecessor branches](./ticket-order.md).

Every ticket contains its branch/base, owned paths, implementation steps,
failure cases, validation, rollback and required handoff. References to
**proposed** functions, files or commands describe work to add, not APIs or
scripts that exist today.

### Success measures

- The four scoped features work locally, with the AI operations using the selected real OpenAI project and
  exact reviewed requests; automated tests remain provider-free.
- No job remains indefinitely queued with an unexplained state. Missing
  configuration, inactive prompts, credits, permission, rate limits, refusal,
  incomplete output, invalid evidence, stale bases and exhausted attempts have
  bounded, visible outcomes and the appropriate explicit recovery path.
- Reloaded data, source provenance, immutable versions and approval pointers
  match the completed work. A generated result never silently approves itself.
- Duplicate delivery, concurrent edits, revoked membership and late completion
  cannot create duplicate versions, overwrite a newer/human result or cross a
  Company/Role boundary.
- Only persisted current-feature state counts as success. No Slack workflow,
  sourcing run, candidate pipeline, outreach draft or delivery is required or
  implied by this plan's completion.
- Every accepted ticket is small, independently green, reviewed against its
  immediate predecessor and evidenced with the required tests.

## Historical evidence at the planning baseline

These findings describe the verified checkout/local diagnosis, not hosted
state. Recheck before implementation; other engineers may land relevant work.

| Finding                                                                                                                                | Evidence                                                                                                                                                                                                                                                                                                                                                                        | Consequence                                                                                                                                                                                |
| -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| An OpenAI key was subsequently present in the workflows env file                                                                       | Earlier safe presence-only check returned nonempty; no value was printed and no live request was made                                                                                                                                                                                                                                                                           | Do not diagnose continuing failure as "no key" without rechecking effective runtime state. Presence does not prove credits, model/tool permissions or process reload.                      |
| Local web, workflows, Inngest and PostgreSQL were running; workflow registry exposed 18 functions                                      | Read-only local health/registry checks; latest local migration `20260904090000`                                                                                                                                                                                                                                                                                                 | Service liveness alone is not AI readiness.                                                                                                                                                |
| Initial Company research failed `configuration_unavailable`; its later retry failed `dispatch_dead_lettered` / `event_payload_invalid` | Sanitized local job/outbox/AI-run status inspection                                                                                                                                                                                                                                                                                                                             | Fix the causal envelope before retrying. Adding a key does not replay terminal jobs.                                                                                                       |
| Company retry/recovery SQL writes a causal outbox UUID; the shared Company envelope rejects it                                         | [Envelope schema](../../../packages/contracts/src/outbox-events.ts), [initial retry](../../../supabase/migrations/20260904010000_activate_company_brain_recovery.sql), [refresh retry](../../../supabase/migrations/20260904030000_activate_company_brain_refresh.sql), [recovery producers](../../../supabase/migrations/20260903230000_activate_company_brain_generation.sql) | A01 changes only Company `causationId` to UUID-or-null and tests real publication. This is a reproduced bug, not a hypothesis about OpenAI.                                                |
| Existing retry E2E bypasses the actual dispatcher validation                                                                           | [Company harness](../../../apps/web/e2e/company-brain-harness.ts) directly marks publication                                                                                                                                                                                                                                                                                    | Add SQL → real dispatcher → fake publisher regression coverage. A green browser test alone missed this defect.                                                                             |
| Routine server-backed tests can inherit real provider configuration                                                                    | [Workflow runtime launcher](../../../scripts/local/verify-workflow-runtime.ts) inherits process configuration; local setup preserves app env files                                                                                                                                                                                                                              | A03a must isolate test child credentials and switches without changing the operator's files. "Remember to remove the key" is not an acceptable final test guarantee.                       |
| A2 claim/recovery paths have additional code-traced gaps                                                                               | [Initial generation claim](../../../supabase/migrations/20260902150000_activate_role_brain_generation.sql), [diff claim](../../../supabase/migrations/20260902200000_activate_role_brain_weekly_diffs.sql), [generation UI](../../../apps/web/src/features/roles/role-brain/role-brain-live-card.tsx)                                                                           | A06a/A07a add focused reproductions and safe recovery for stale pending/abandoned processing work. These scenarios are code-traced, not claimed as already reproduced by a live local run. |
| Role Brain and Company Brain adapters exist; Strategy has independently default-off composition                                        | [Role extraction](../../../packages/integrations/src/role-brain/openai-role-brain.ts), [Company research](../../../packages/integrations/src/company-brain/openai-company-brain.ts), [Strategy composition](../../../apps/workflows/src/lib/strategy-ai.ts)                                                                                                                     | Reuse these vertical slices. Do not build another AI orchestration framework.                                                                                                              |
| The local A2/A3 prompts were active; the A4 prompt seeds/local rows were inactive                                                      | [Reviewed A4 seeds](../../../supabase/migrations/20260904080001_seed_strategy_openai_prompts.sql), read-only lifecycle metadata                                                                                                                                                                                                                                                 | A4 requires active prompt **and** its exact-`1` switch **and** key. There is no OpenAI dashboard setting that activates a Provena SQL prompt.                                              |
| Prompt content/lifecycle history is immutable                                                                                          | `private.protect_ai_prompt_version` in [baseline migration](../../../supabase/migrations/20260830020852_create_v1_product_schema_baseline.sql)                                                                                                                                                                                                                                  | New model/schema/template selections need new prompt versions; no in-place correction or clearing timestamps.                                                                              |
| JD retrieval is already deterministic; the Role extractor reads transcripts, not JD text                                               | [JD reader](../../../packages/integrations/src/jd-extraction/resolver.ts), [ADR 0007](../../adr/0007-bounded-web-document-extraction.md), [PRD intake](../../PRD.md#31-intake--role-setup)                                                                                                                                                                                      | Test paste/URL extraction and persistence; do not invent a second "JD AI" or silently feed JD into Brain provenance.                                                                       |

### Known gaps and assumptions

- No paid compatibility, latency, semantic-quality or selected-account test was
  performed during planning. Public model documentation cannot prove access in
  this project's account.
- Current A2 schemas contain constraints requiring exact provider-subset
  verification. Runtime validation remains authoritative even if a provider
  projection must omit unsupported syntax.
- Existing fake-provider evaluations are not model-quality evidence. Company
  evaluation coverage currently includes a test of fixture case names; broaden
  it to assert expected facts, unknowns and provenance.
- The checkout contains a pre-existing `supabase/config.toml` edit. It belongs
  to the user and is outside this plan's documentation changes.
- Feature scope is confirmed. H0 still assigns delivery ownership; H1–H4 are
  local-environment, account, data/budget and activation evidence gates. Their
  unchecked items are not assumed complete merely because a key is present.

## Scope

### Feature-to-ticket coverage

| Feature                         | What "working locally" means                                                          | Tickets           |
| ------------------------------- | ------------------------------------------------------------------------------------- | ----------------- |
| JD paste/public-URL extraction  | Bounded text stored once; useful preserved paste fallback; no LLM call                | A13/A15           |
| Transcript → initial Role Brain | Nine-section grounded unapproved draft; human edits/approval/reload                   | A01–A06a, A14–A15 |
| Later transcript analysis       | Reviewable add/change/remove proposals; explicit resolution; approval relocks         | A07/A07a, A14–A15 |
| Company research                | Required public web research, supported facts/sources or honest unknowns; retry works | A01, A08, A14–A15 |
| Company refresh/re-research     | Monthly/manual work preserves human sections, rejects stale completion                | A09, A14–A15      |
| Strategy generation             | Exact approved/current Brain inputs; persisted Filters/Criteria; explicit approval    | A10–A11, A14–A15  |
| Strategy conversation           | Grounded answers/pushback/refusal; only explicit confirmation changes Strategy        | A10, A12, A14–A15 |

### Non-goals

- **No Slack integration or dependency:** no Slack app, scopes, tokens,
  workspace/channel setup, OAuth, webhooks, posting, client approvals,
  submission handoffs or chase drafts. Keep the existing inactive Slack UI
  inactive. Do not add a Slack-channel or warmed-mailbox requirement to Brain
  or Strategy readiness, and do not bypass the separate Role publish gate.
- No sourcing runs, Crust acquisition, candidate scoring/highlights/enrichment,
  feedback-corpus learning, expansion suggestions, sequence drafting, reply
  triage/drafts, submission notes, intro drafts, chase automation or sending.
  Existing Strategy conversation and its explicit proposal confirmation remain
  in scope; a separate candidate-feedback learning engine does not.
- No audio transcription, meeting capture, external transcript integration or
  new JD-to-Brain AI path. Use the existing pasted/uploaded transcript input.
- No hosted rollout, production data access, account purchase/change,
  real model call, GitHub issue/PR/commit or deployment occurs while writing this
  plan. Implementing its code does not itself authorize paid execution or
  provider-account changes.
- No new provider router, autonomous recruiting agent, general RAG stack,
  vector database, fine-tuning system or all-purpose prompt dashboard. Reuse
  the current capability-specific OpenAI adapters and immutable prompt patterns.

OpenAI is the only AI/provider account needed for this scope beyond the
existing local application stack. No Slack, Crust, Instantly or HeyReach key is
required. Other integrations and full V1 remain outside this completion claim.

### Constraints

Small PRs are a delivery requirement, not a reason to omit security or tests.
The target is 300–700 handcrafted changed lines per code PR, including tests
and docs. More than 1,000 requires a written split **before implementation**.
Count added plus removed lines; separately disclose generated/catalogue deltas.
A copied multi-thousand-line SQL function is handwritten change, not generated
noise. Prefer a small feature helper and a reviewed call site where architecture
permits; never perform a risky refactor just to make the line count look small.

If an estimated ticket cannot fit, replace it with numbered sequential children
and update all bases before starting. Valid early children can prove a bounded
domain/provider contract or a closed persistence capability. They may not expose
a half-authorized business workflow. Keep new prompts inactive and new endpoints
unexposed until their safe consumer is present. Existing capabilities should
often need verification-only PRs, not rewrites to satisfy a ticket title.

## Sources and decisions

| Question                                   | Authority                                                                                                                                                                 | Planning effect                                                                       |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| What is live?                              | Checked code/tests/config/migrations, README and root AGENTS                                                                                                              | Separate enablement from new implementation.                                          |
| What behavior is intended?                 | Assigned task, accepted ADRs, PRD and reviewed feature contracts                                                                                                          | Do not treat fixtures as product intent or target tables as live code.                |
| Durable workflows/security                 | [Integration contracts](../../INNGEST_AND_INTEGRATION_CONTRACTS.md), [ADR 0005](../../adr/0005-transactional-outbox-dispatch.md)                                          | Persist first; IDs-only events; fenced claim/complete; provider outside transactions. |
| Database changes                           | [Supabase contract](../../SUPABASE_IMPLEMENTATION.md), [ADR 0001](../../adr/0001-supabase-sql-migrations.md), [ADR 0006](../../adr/0006-precreated-v1-schema-baseline.md) | Forward migration authority, scoped grants/RLS, compatibility and projection tests.   |
| Local activation/secrets                   | [Environment contract](../../ENVIRONMENTS_SECRETS_AND_DEPLOYMENT.md), [operations](../../OPERATIONS_RUNBOOKS.md), H1–H4                                                   | No hosted activation or unreviewed prompt-row edits.                                  |
| Provider capabilities/account requirements | Current official documentation linked in [prerequisites](./prerequisites.md) and account evidence gates                                                                   | Public support is not account entitlement or a paid-test result.                      |

Structured Outputs gives a constrained output shape, not factual correctness.
Keep strict runtime/source validation and separately assess support, omission
and contradiction. Test exact schemas, refusal and incomplete-output handling
against the selected model before claiming compatibility.
[Official Structured Outputs guidance](https://developers.openai.com/api/docs/guides/structured-outputs).

Use a small repository-local evaluation runner and human-calibrated,
task-specific cases. There is no need to introduce a hosted evaluation service
to enable these workflows.
[Official evaluation guidance](https://developers.openai.com/api/docs/guides/evaluation-best-practices).

## Architecture and contract impact

```text
Member action or bounded scheduler
  → protected PostgreSQL command: authorize + pin inputs + persist intent
  → registered IDs-only outbox event in exactly one dispatcher lane
  → Inngest claim with lease/token + sensitive input reload
  → bounded provider request outside any database transaction
  → strict output/evidence validation + exact-base fenced completion
  → protected read → reloadable draft/proposal/failure → explicit human decision
```

| Surface         | Intended change                                                                               | Compatibility/failure boundary                                                                                           |
| --------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Product/domain  | Make the existing four features usable without widening their product contracts               | No model controls admission, scope, approval or external side effects.                                                   |
| Data/migrations | Repair event/recovery contracts and add immutable prompt revisions through forward migrations | Preserve historical runs/versions; include grants, RLS, revision, backup classification and Prisma projections.          |
| Events/workers  | Repair and verify the existing Role Brain, Company Brain and Strategy workers                 | A2/A3/A4/generic lanes remain mutually exclusive; feature event registration cannot steal another lane.                  |
| UI              | Verify current feature interfaces show persisted state, sources and supported recovery        | Thin actions/pages, localized copy, existing semantic tokens/components; empty/error/revoked/stale states stay explicit. |
| Providers       | Existing OpenAI Responses adapters for Role Brain, Company Brain and Strategy                 | No provider call inside a transaction; validate untrusted wire data; no silent model fallback.                           |
| Security/config | Workflows-only key, separately approved local prompt lifecycle, feature-specific readiness    | No client-exposed secrets or administrator activation endpoint; hosted defaults stay inactive.                           |
| Operations      | Content-free status and bounded manual acceptance evidence                                    | Distinguish missing usage from zero; no prompt/transcript/message/raw error in telemetry.                                |

### Invariants

1. PostgreSQL is canonical. No durable business queue/state in module memory or
   temporary files, including in development.
2. Member-initiated commands and protected UI reads check the active Member and
   Company/Role scope, not just the tab control. System jobs instead require the
   worker role, active aggregate scope and their exact trusted intent/source
   authorization; they must not invent a Member to impersonate. Existing
   direct-route limitations do not authorize new bypasses.
3. Source versions, prompt/model/schema, policy, job base and completion fence
   are pinned. Claim reloads sensitive content in the sensitive step; events and
   step outputs carry only allowed metadata.
4. Keep provider-schema projection separate from authoritative domain checks.
   Reject nonexistent/cross-scope sources, duplicate/invalid references and
   unsupported claims; do not manufacture citations to make output validate.
5. Human correction wins. Brain edits, transcript-diff application and Strategy
   proposal confirmation must not leave a stale approval presented as current.
   Preserve historical approval pointers and require exact-current approval.
6. External generation is not guaranteed exactly-once across a network timeout.
   Persist intent, cap charged attempts, and guarantee fenced/idempotent
   **effects**. Unknown provider completion cannot justify unbounded reissue.
7. New features remain absent/unavailable until their inputs and safe consumer
   exist. Test fixtures never become an implicit production fallback.

### Failure and degraded behavior

| Failure                                                                    | Required result and recovery                                                                                               |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Key/prompt/switch unavailable                                              | No alternate fake content; fixed safe status; operator configures, then uses exact eligible retry/request.                 |
| Authentication, permission, invalid model/schema, credits/spend exhaustion | Non-transient operator-action category; preserve prior good content; no retry storm or raw provider error.                 |
| Transient rate limit/network/5xx                                           | Existing bounded workflow policy and leases; cap attempts/concurrency; preserve usage uncertainty after ambiguous timeout. |
| Refusal, incomplete or invalid evidence                                    | Controlled failed/refused result, not partially accepted facts or a successful empty placeholder.                          |
| Edited/approved base changes during work                                   | Completion loses its fence; old output never overwrites new state. UI offers only supported new work.                      |
| Inngest unavailable after commit                                           | Intent remains durable; best-effort wake is not the source of truth; dispatcher/recovery resumes safely.                   |
| Required transcript or current/approved Brain input missing                | Content-free unavailable/input-needed state; no fabricated inputs or bypass of the existing approval contract.             |

Classify billing-related 429 responses separately from temporary request/token
rate limits using allowlisted status/type/code mappings. Do not treat every 429
as recoverable or expose the provider's body.
[Official error codes](https://developers.openai.com/api/docs/guides/error-codes).

## Delivery graph

```text
H0/H1 → A01 → A02 → A03 → A03a → A04 → A05 → A06 → A06a
      → A07 → A07a → A08 → A09 → A10 → A11 → A12 → A13
      → A14 → A15 [all four scoped features accepted]
```

This is one continuous chain, not parallel branches. H2–H4 must be satisfied
before their gated operations; offline coding does not require a paid provider
call. The exact [PR order](./ticket-order.md) is authoritative for predecessors.

### Stack rules and base records

- A01 starts on `main` at the verified base, or a newly verified descendant
  recorded before work. Every other PR targets its immediate predecessor, not
  `main`. Once a predecessor merges, the coordinator retargets/rebases as needed
  and re-verifies; never invent a future SHA.
- Every ticket records its branch and predecessor. The initial status of every
  ticket is **Planned**, PR **N/A**. Future base SHAs are **unassigned until the
  predecessor exists**. Before a ticket starts, record the actual full SHA and
  PR/base branch in its ticket. These per-ticket records are the authoritative
  status ledger; the index only records navigation and order.
- A03a, A06a and A07a are real sequential PRs, not optional subtasks inside
  oversized parents. Reconcile any equivalent newly merged work through a
  verification-only ticket instead of building it twice.
- A15 completes this plan. Do not add another feature, integration or acceptance
  phase as an implied successor.
- Authorize commits, pushes, issues and PR creation separately. Each actual PR
  follows the repository templates and includes exact base, acceptance,
  commands/results, side effects, rollback and predecessor/successor links.

### Delivery ownership and acceptance gates

| Stage                                      | Tickets                  | Proposed owner                                    | Entry requirements                                                          | Exit                                                                                 |
| ------------------------------------------ | ------------------------ | ------------------------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Shared readiness and failure handling      | A01–A05, including A03a  | Engineer A + reviewer                             | H0/H1                                                                       | Correct publication, truthful status, isolated routine tests and controlled failures |
| Role Brain extraction and diffs            | A06–A07a, including A06a | Engineer A                                        | Prior stage                                                                 | Exact schema/evidence contracts, bounded recovery and human review preserved         |
| Company Brain initial research and refresh | A08–A09                  | Engineer A                                        | Prior stage                                                                 | Grounded research, working retries and preservation of human-owned sections          |
| Strategy generation and conversation       | A10–A12                  | Engineer A + local activation reviewer            | Prior stage; H4 before A10 exception implementation; H1–H4 before execution | Local prompt readiness, grounded drafts/proposals and exact-current approval         |
| JD and integrated local acceptance         | A13–A15                  | Engineer A + stack coordinator + product reviewer | Prior stage; H2–H4 before paid operations                                   | Deterministic JD storage plus real-path proof for all scoped AI capabilities         |

A14 proves selected-account compatibility with exact bounded requests; A15
proves the product journey through real commands, dispatchers, workers and
reload. Neither an adapter-only canary nor fake-provider tests replace that
final end-to-end evidence.

## Concurrency and conflict map

| Resource                                                                 | Users                                   | Coordination rule                                                                                       |
| ------------------------------------------------------------------------ | --------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Root `package.json`, config exports, architecture checks and env example | Local AI tooling/config tickets         | One writer at a time; avoid unrelated dependency/lockfile changes.                                      |
| `supabase/migrations`, revision/Prisma/pgTAP catalogues                  | Database tickets                        | Allocate each migration after its predecessor is known; never edit historical SQL; test the exact base. |
| Event registry and generic/A2/A3/A4 dispatch composition                 | A01 and current-feature lifecycle tests | Preserve lane isolation; capability dispatchers must not claim Outreach or other unrelated events.      |
| Role/Company Brain and Strategy pointers/protected reads                 | Brain/Strategy tickets                  | Preserve exact-base contracts, immutable versions and human ownership; no approval bypasses.            |
| Local Docker/ports 3000/3001/8288/54322                                  | Foundation, browser and paid acceptance | Serialize resets/server-backed tests; reserve one owner; stop only owned processes.                     |
| OpenAI credits and approved input cohort                                 | Authorized A14/A15 acceptance only      | Use the finite H3 execution envelope; no live calls during routine tests.                               |
| Existing `supabase/config.toml` edit                                     | User                                    | Preserve; do not absorb into this plan or any unrelated ticket.                                         |

Research/unit-test authoring may run concurrently, but this requested GitHub
stack is sequential. Handoffs record actual SHA, passed/failed/not-run checks,
data touched, external effects, remaining assumptions and released resources.

## Validation contract

Use Node **24.19.0** and pnpm **11.24.0**. `pnpm install --frozen-lockfile`
must succeed before implementation gates. Existing relevant commands are in
[package.json](../../../package.json); a proposed command is unavailable until
its owning ticket adds and tests it.

| Change type                         | Required evidence                                                                                                   |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Any code                            | Closest package/file tests, then `pnpm check`                                                                       |
| Database objects or background jobs | Above plus `pnpm check:foundation`                                                                                  |
| User-visible web behavior           | Above plus `pnpm test:e2e`, keyboard/focus/error/loading/reload and relevant viewport inspection                    |
| Backup/recovery tooling itself      | Above plus `pnpm backup:recovery:smoke`, in the documented order; this plan should not need that tooling changed    |
| Documentation-only                  | Prettier on touched files, `git diff --check`, link/path/command/status verification                                |
| Real provider compatibility/quality | Separate H2/H3-approved local lane; exact request/version/cost/semantic evidence; never inferred from mocks         |
| Actual PR handoff                   | Complete diff versus actual base and all applicable application/database CI jobs, not just the required-check badge |

`pnpm check:foundation` resets local data and includes other gates; do not run
it against an operator's wanted state. Routine suites require synthetic Member
state and must not race `pnpm dev`/Member sync. Run serialized disposable-state
gates **before** arranging the live acceptance cohort. No destructive test may
run in parallel with another agent or the paid lane.

A03a makes provider isolation automatic in routine test children, including
when a developer has real values in `apps/workflows/.env.local`. Before it
lands, use the explicit empty-credential command variants in the core tickets;
unprefixed server-backed execution is not safe merely because tests usually
inject fakes. Isolation must also prevent unrelated checked provider paths from
activating accidentally; this safety check does not require their credentials.

### Per-capability evaluation and acceptance

Tests must cover at least one normal, sparse/unknown, contradictory/adversarial,
stale and failed/retried case per relevant capability. Keep fixtures small and
use stable evidence IDs. A paid functional cohort is not a statistically strong
quality benchmark; report denominators and which cases actually ran.

| Capability               | Hard checks                                                                                                  | Human semantic check                                                                                                   |
| ------------------------ | ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| JD ingestion             | Bounded paste/HTTPS retrieval, private/reserved destination protection, authorization and idempotent storage | Readable stored JD and preserved paste fallback; no LLM call or invented Brain provenance.                             |
| Role extraction/diff     | Nine-section schema; same-Role valid line refs; exact-base effects                                           | Every asserted fact is supported, negation/numbers preserved, absent information not invented; removals have evidence. |
| Company research/refresh | Required web tool; URLs in consulted sources; correct identity; ownership fence                              | Source actually supports the section; ambiguous names/unsupported funding remain unknown; human prose survives.        |
| Strategy/proposals       | Supported filters/criteria; IDs/weights/hard exclusions valid; explicit confirmation                         | Proposed targeting matches Brains and explains conflicts; no unapproved relaxation.                                    |

Zero authorization, suppression, source-scope, stale-write, secret leakage or
unintended-send failures are acceptable. Any unsupported material factual claim
in the approved live acceptance cohort blocks the affected capability until a
bounded fix and fresh authorized evaluation pass. Do not hide model-quality
failures by lowering thresholds after looking at outputs. Broader comparative
benchmarks require a separately pre-registered rubric/cohort/budget and are not
claimed by the initial 18-operation A14/A15 acceptance envelope.

## Rollout and recovery

| Phase                    | Action                                                                                                            | Abort/recovery                                                                                                |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Offline implementation   | Land small tested changes; keep prompts/gates unavailable where required                                          | Fix contract/test failures before proceeding; no provider access is needed.                                   |
| Local preflight          | H1–H4, status/backlog review, bounded account canary with consumers stopped                                       | Reject wrong topology/hash/account/cost state before the first call.                                          |
| Scoped local opt-in      | Configure workflow key and exact A4 gates; activate only enumerated local prompt versions; sync intended registry | Stop owned consumers on unsafe output or unexpected work; preserve intent/history and use protected recovery. |
| Accepted local operation | Document ordinary workflow and retry limits; keep paid evaluation separate                                        | Human edits remain usable during provider outages; show accurate last-good content and job failures.          |

Forward migrations precede consumers that require their revision. Keep old
versions readable during compatible rollouts; new consumers must not mutate old
immutable content. A rollback pauses new work and deploys a forward correction
when necessary; it does not delete AI history, rewrite successful status or
reverse one-way prompt lifecycle timestamps. Do not advertise hosted rollback
procedures as something this local plan executed.

## Slice details

All 18 specifications are in [core tickets](./core-tickets.md). They inherit
the invariants, size cap, human gates and validation contract here; none can
waive them. A15 is the only final integrated acceptance ticket and must document
all four features, ordinary recovery, local setup and the explicit exclusions.

## Human gates still to close

The four-feature scope and exclusion of Slack are confirmed, not open product
decisions. [H0–H4](./prerequisites.md) record delivery ownership and the required
local-environment, account, data/budget and activation evidence. Close each
before its stated boundary. No future integration, sourcing policy or
downstream workflow handoff blocks this stack.

## Historical validation evidence

| Scope                 | Evidence                                                                                                        | Result                                                                                                                                                         |
| --------------------- | --------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Planning baseline     | `git status --short --branch`, full HEAD verification; targeted source/SQL/test/config inspection               | Observed at the recorded base; user config edit preserved                                                                                                      |
| Root-cause diagnosis  | Earlier sanitized local health/job/prompt/outbox inspection and synthetic causal-envelope reproduction          | Company retry schema contradiction reproduced; no provider call                                                                                                |
| Provider research     | Official OpenAI pages linked in this plan and prerequisites, researched 2026-09-04                              | Documentation evidence only; account-specific gates remain open; scope revision makes no new provider claim                                                    |
| Plan artifacts        | Prettier, `git diff --check`, untracked-file whitespace checks, local links and exact ticket-chain verification | Passed for all 4 files: 60 local links/anchors, all 18 ticket predecessors/index branches and 9 existing root commands verified; no excluded-phase references. |
| Implementation tests  | Code, foundation, browser and integration gates named above                                                     | Not run: this revision changes documentation only                                                                                                              |
| Paid local acceptance | H3-authorized execution                                                                                         | Not run; no approval or paid calls made by this plan                                                                                                           |
| Remote CI/release     | Actual future PR workflow evidence                                                                              | N/A; no commit, push, PR or deployment requested                                                                                                               |

## Historical progress log

| Date       | SHA                                        | Change/evidence                                                                                                                                                                                                | Next step                                                           |
| ---------- | ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| 2026-09-04 | `382c9f9951fc1dc4b7bd321e5afa57ca29cc8afc` | User narrowed scope to existing JD ingestion, Role Brain, Company Brain and Strategy; explicitly excluded Slack. Removed future-feature phases, tickets and prerequisites; preserved the 18-ticket core chain. | Close pre-coding human prerequisites, then separately authorize A01 |

## Original acceptance checklist (historical)

- [x] User confirmed the four-feature scope and exclusion of Slack.
- [ ] H0 ownership and required H1–H4 evidence recorded.
- [ ] All 18 tickets accepted against their actual predecessors and SHAs.
- [ ] JD ingestion and each scoped AI capability have the required live/offline evidence.
- [ ] No Slack, sourcing, outreach or downstream dependency introduced.
- [ ] Required local tests and applicable remote application/database checks green.
- [ ] Lasting docs reflect exact current behavior, operational owner and recovery.
- [ ] Paid executions, limitations and released shared resources recorded.
- [ ] Plan marked `Done` or `Superseded` only when its scoped outcome is met.

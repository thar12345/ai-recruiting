# Engineer A: Crustdata sourcing runs and scoring

| Field                  | Value                                                                                                                                                                                                                                                                      |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status                 | `In progress` — A5-01–14 are published with all 28 exact-head CI/Database checks green; A5-15 source and activation packet are implemented; local validation is complete; publication checks and external acceptance, including unproved account isolation, remain pending |
| Owner                  | Engineer A / Shivam; Engineer B reviews the shared Crust and contact-safety seams                                                                                                                                                                                          |
| Tracking               | Local ticket IDs `A5-01` through `A5-15`; published PRs and exact heads are linked in the execution ledger                                                                                                                                                                 |
| Target                 | Complete BUILD_PLAN A5, including imports and Expand, with a narrow A8 prerequisite and an honest A6 handoff                                                                                                                                                               |
| Target branch          | `main`                                                                                                                                                                                                                                                                     |
| Original planning base | `15152c5d6797e972de5e3e0d079eb39c8793f9a0`                                                                                                                                                                                                                                 |
| Last verified          | `2026-09-10` (UTC)                                                                                                                                                                                                                                                         |
| Reverification         | Before A5-01, before each dependent PR, and after any change to A4, contact enrichment, schema revision, or provider permissions                                                                                                                                           |

## Outcome

An active Member can take a reviewed Strategy, activate a Draft Role explicitly, request 100–500 candidate profiles (default 300), and inspect a persisted run whose candidates have been checked for suppression and duplicate/recent contact, evaluated by the scoring agent, and assigned code-derived tiers and grounded reasons. Reload and worker interruption preserve successful work. CSV and LinkedIn imports enter the same pipeline. A small completed pool produces a proposed expansion that requires human confirmation. A subsequent search requires the reviewed feedback check specified by the database architecture.

The deliverable is a sequential stack of fifteen reviewable PRs. Each ticket below is a copyable developer assignment with a concrete outcome, implementation boundaries, acceptance tests, validation, and handoff. Complete them in order; the whole set, including acceptance and account verification, is the feature definition of done.

Current branch, head, PR, validation and blocker evidence is maintained in the
[execution-status ledger](./execution-status.md).

Read this file, [the implementation contract](./implementation-contract.md), and [the dated provider findings](./provider-findings.md) before starting any ticket. Proposed names in those documents become authoritative only when their owning ticket lands. Existing paths and symbols are identified separately from new ones.

### Success measures

- A newly created, genuinely persisted Role reaches a real scored run through UI actions, without fixture IDs or manual SQL activation.
- The stored request represents the exact reviewed Filters. No provider default, autocomplete suggestion, prompt, import, or recovery path silently changes their meaning.
- Every eligible result has one accepted evaluation of its exact profile snapshot and Criteria; reasons and criterion evidence survive reload. Tier 3 is visible on demand and never automatically rejected.
- Suppression has no override. A recent-contact override applies to one result and is explicitly attributable to an active Member.
- A synthetic 300-profile run interrupted after 200 committed evaluations does not repeat those evaluations or its settled search call.
- Imports, expansion, repeat runs, partial failure, cancellation, account failure, and stale-version behavior are usable, tested states.
- Every PR is green against its immediate predecessor, with both required application and database workflows verified at its current head.
- A bounded, authorized real-account canary proves the actual REST adapter and actual scoring adapter, with redacted cost and result-quality evidence. A configured key alone is insufficient evidence.

## Current evidence

These are source-inspection findings, not claims that the repository's full test suite was rerun while planning.

| Observed behavior                                                     | Evidence at the verified base                                                                                                                                   | Implication                                                                                             |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| A4 is live, versioned and human gated                                 | `packages/domain/src/strategy.ts`; `packages/application/src/strategy-readiness.ts`; `supabase/migrations/20260904060001_activate_strategy_review.sql`          | Reuse generation/edit/agent/approval and the transactional readiness helper                             |
| Current Crust mapping is already modern and extensive                 | `packages/contracts/src/strategy-crustdata.ts` contains API version `2025-11-01`, a data-only manifest, wire validation, golden and rejected vectors            | Implement the missing compiler; do not replace A4 with raw provider JSON                                |
| Mapping is not an executable provider client                          | The manifest explicitly excludes a compiler, client, entitlements, defaults and fallbacks                                                                       | Golden request shapes alone do not prove a real call works                                              |
| A4 has a correlation gap to resolve                                   | `current_role_description` is supported text but is absent from the employment-field classification in `packages/domain/src/strategy.ts`                        | Audit title/company/description same-job semantics before dispatching real queries                      |
| Readiness needs an Active Role                                        | A4 domain readiness and `private.lock_current_approved_strategy_for_sourcing`; Create Role persists Draft                                                       | Add an explicit activation path; Brain/Strategy approval must not acquire hidden lifecycle side effects |
| A5 relational objects exist default-deny                              | `supabase/migrations/20260830020852_create_v1_product_schema_baseline.sql`; review evidence added in `20260830224500_add_review_evidence_and_company_facts.sql` | Add feature commands and work evidence, not duplicate Run/Person/Candidate tables                       |
| Initial Candidate transition is available internally                  | `private.open_candidacy` in `20260830215826_activate_candidate_pipeline_transitions.sql`                                                                        | Compose it after eligibility; do not insert a naked Candidacy                                           |
| Sourcing and Review still include fixture product states              | `apps/web/src/features/roles/components/sourcing-screen.tsx`; `review-screen.tsx`; Role review page                                                             | Live run navigation must never open a fixture-backed review action                                      |
| Crust contact enrichment exists under B                               | `packages/integrations/src/outreach/crust/`; `20260907053807_contact_enrichment_ledger.sql`; `20260907085155_provider_connection_probe_crust.sql`               | Share transport/discovery, preserve contact-specific admission and separate spend                       |
| Existing Crust permit/proof is contact-specific                       | `app.enrichment_call_gate` refers to contact work; account discovery checks `/person/contact/enrich`                                                            | Neither authorizes search or profile evidence lookups                                                   |
| A5 outbox consumers are target contracts only                         | `packages/contracts/src/outbox-events.ts`; `apps/workflows/src/app/api/inngest/route.ts`                                                                        | Register producers, exact dispatcher lane, consumers and recovery together                              |
| Current MCP account has usable search but incomplete scoring evidence | Free account metadata described in [provider findings](./provider-findings.md)                                                                                  | Distinguish searchable, returned, and enrichable fields; reverify the workflows key separately          |

## Scope and ownership

In scope: BUILD_PLAN A5 / PRD V1-SRC-4, 6–19 and 26; compatibility changes to A4; protected lifecycle activation needed for that journey; stored runs and costs; source facts; identity and surface safety; AI scoring; live run results; read-only review handoff; imports; expansion; narrow V1-SRC-11/12 feedback review before repeat search; operational recovery and acceptance.

Full A6 review remains a later feature: persisted queue position, Approve/Reject/Skip, reasons and bulk actions, Tier-1 review-time profile enrichment, explicit Tier-2 full-profile loading and standout chips. A7 Candidates drawer/history and health work remain later. This stack produces their canonical inputs and a real read-only handoff, not an assertion that A6 is done. B retains publish, contact enrichment, outreach, messages and send-time safety. This stack creates no campaign membership and sends nothing. Crunchbase, company-logo acquisition, Crust watchers, async batch APIs, live search, provider semantic ranking and a pipeline-diagnostic chatbot are outside A5.

The import lookup is an explicit PRD exception to withholding per-person profile lookups until review. It is bounded to the Member's imported rows and has its own profile-lookup budget. It never justifies enriching all search results.

## Decisions carried into ticket A5-01

The implementation contract selects concrete defaults where the PRD is silent. A5-01 records them in the permanent contracts and fixtures before other tickets depend on them. This is a proposal to implement, not evidence that these policies already exist.

| Topic                      | Selected decision                                                                                                                                                                                                                            |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A5/A8 conflict             | Include mandatory pre-run feedback review in A5-13; do not weaken the accepted database start gate to defer it                                                                                                                               |
| Expand ownership           | A5-12 owns it, matching BUILD_PLAN A5; correct the older A4 plan's A8 assignment                                                                                                                                                             |
| Draft Role                 | Explicit Member activation to Active, independently audited, with approved current Brains/Strategy; no outreach-readiness prerequisite                                                                                                       |
| Tier thresholds            | Version 1: Tier 1 `>=80`, Tier 2 `>=50` and `<80`, Tier 3 `<50`; exact decimal and scoring rules in implementation contract                                                                                                                  |
| Qualified                  | New eligible results with successful Tier 1 or 2 evaluations; `<20` evaluated only for a fully successful terminal Crust run                                                                                                                 |
| Initial search retrieval   | One bounded indexed Search request with `limit = requested_batch_size` (100–500, inside provider maximum 1000); keep cursor evidence but do not auto-page or refill exclusions                                                               |
| Repeated query             | A frozen, bounded exclusion snapshot of already surfaced identities and still-valid prior safety exclusions avoids repeating a blocked head; authoritative dedupe still runs locally                                                         |
| Changes after Run start    | Preserve pinned Strategy/Brain inputs and allow an accepted run to finish after ordinary edits; revocation, lifecycle suspension, unsafe contact or provider stop prevents new relevant work                                                 |
| Uncertain paid calls       | Preserve ambiguous attempt and cost reservation; retry transport freely, authorize a replacement paid call only explicitly and within a new bounded allowance                                                                                |
| Unknown evidence           | Separate unknown from missed; never invent descriptions, names, achievements or negative findings; expose manual-review rows outside Tier 3 collapse; evidence-poor cohorts explain the limitation instead of automatically relaxing Filters |
| 90-day contact             | Provider-confirmed successful outbound email/LinkedIn in the same Company, another Role, in `(check_time - 90 days, check_time]`                                                                                                             |
| Active partial run         | Retry missing work, close with unresolved failures, or cancel; partial never strands the Role permanently                                                                                                                                    |
| Account rates              | Endpoint-specific pacing; honor an aggregate token cap only when explicitly reported, preserving B's own contact permit                                                                                                                      |
| Filter capability evidence | Published supported field/operator registry and fresh selected-key endpoint evidence are separate from response-field grants; no invented per-filter grant API                                                                               |

External dependencies have a resolution ticket: the selected workflows account's grants and semantics are reverified in A5-01 and A5-15, local SDK/concurrency is verified in A5-14 while the hosted account plan remains an explicit A5-15 proof, and the scorer model/rate card is pinned before A5-08 is activated. Nothing depends on an undocumented placeholder command or a secret pasted into an issue.

## Delivery graph and GitHub stack

```text
main → A5-01 → A5-02 → A5-03 → A5-04 → A5-05
     → A5-06 → A5-07 → A5-08 → A5-09 → A5-10
     → A5-11 → A5-12 → A5-13 → A5-14 → A5-15
```

All tickets are owned by Engineer A. Their current state and validation evidence are in the execution ledger. Published predecessor bases are recorded below; the remaining unpublished base is filled when that ticket is published. The original planning base above is retained as historical context; A5-01 was subsequently rebased as recorded below.

| Ticket / PR title                                                                      | Branch                               | Immediate Git base                   | Base SHA                                   |
| -------------------------------------------------------------------------------------- | ------------------------------------ | ------------------------------------ | ------------------------------------------ |
| [A5-01 — Lock sourcing contracts against Crustdata](./tickets/A5-01.md)                | `codex/a5-01-sourcing-contracts`     | `main`                               | `64edd0cd2b6bf1c853035ab7c96aa742b2de64ed` |
| [A5-02 — Share Crust capability discovery and pace sourcing calls](./tickets/A5-02.md) | `codex/a5-02-crust-capabilities`     | `codex/a5-01-sourcing-contracts`     | `10962e9f660ddaa0fe57d4d3728c2b99a2207044` |
| [A5-03 — Compile reviewed Strategy filters exactly](./tickets/A5-03.md)                | `codex/a5-03-strategy-compiler`      | `codex/a5-02-crust-capabilities`     | `4de5ba7b60c2dc4555455144dd89c4c117daf26d` |
| [A5-04 — Make Strategy creation and review executable on Crust](./tickets/A5-04.md)    | `codex/a5-04-strategy-compatibility` | `codex/a5-03-strategy-compiler`      | `28ac5644b95c1bfc864ab90782953fb15574adaa` |
| [A5-05 — Activate a Role and request a durable sourcing run](./tickets/A5-05.md)       | `codex/a5-05-request-sourcing-run`   | `codex/a5-04-strategy-compatibility` | `3d3d87f5a228140b4830ee2ecc51ebb0a0cbe564` |
| [A5-06 — Retrieve and retain a bounded candidate batch](./tickets/A5-06.md)            | `codex/a5-06-search-retrieval`       | `codex/a5-05-request-sourcing-run`   | `57cf398806cd79c0ae4ad259f0c8ad87c7586219` |
| [A5-07 — Surface unique candidates with contact-safety evidence](./tickets/A5-07.md)   | `codex/a5-07-safe-surfacing`         | `codex/a5-06-search-retrieval`       | `af1ed6fd0b34eec10713d75918f93b43dff00682` |
| [A5-08 — Score a candidate against the pinned rubric](./tickets/A5-08.md)              | `codex/a5-08-candidate-scoring`      | `codex/a5-07-safe-surfacing`         | `04d66d5011902a5fb11a13406c79dab903fd52b5` |
| [A5-09 — Finish and recover scored batches under budget](./tickets/A5-09.md)           | `codex/a5-09-batch-recovery`         | `codex/a5-08-candidate-scoring`      | `977f3ad8cba377a5a6ad7eda3023f2b6a39d5110` |
| [A5-10 — Show persisted run results and review evidence](./tickets/A5-10.md)           | `codex/a5-10-run-results`            | `codex/a5-09-batch-recovery`         | `4db13e6925b3b4ed2270a170b93a5338630ca51a` |
| [A5-11 — Import candidates through the sourcing pipeline](./tickets/A5-11.md)          | `codex/a5-11-candidate-imports`      | `codex/a5-10-run-results`            | `bff89caa49e6a88944f725c02c5bb3ddb9f02338` |
| [A5-12 — Propose and confirm expansion of thin runs](./tickets/A5-12.md)               | `codex/a5-12-expansion`              | `codex/a5-11-candidate-imports`      | `e5f03d8c95d702d779a8bc544f72f45baffdf2a4` |
| [A5-13 — Review recent feedback before another search](./tickets/A5-13.md)             | `codex/a5-13-feedback-review`        | `codex/a5-12-expansion`              | `23fa7dc7f8fcb31b355347ffab28f9ee59faeac0` |
| [A5-14 — Prove the complete sourcing workflow without providers](./tickets/A5-14.md)   | `codex/a5-14-workflow-acceptance`    | `codex/a5-13-feedback-review`        | `f8d6856c5de614c34b249d09e2dd1127ed93a66e` |
| [A5-15 — Verify the real account and prepare sourcing activation](./tickets/A5-15.md)  | `codex/a5-15-account-acceptance`     | `codex/a5-14-workflow-acceptance`    | record predecessor HEAD                    |

Each PR targets its immediate predecessor. A reviewer must be able to examine that incremental diff alone. Record its issue, PR URL, head SHA, actual base SHA and CI run links in this table as work proceeds. Use the repository PR template and an outcome-focused title above; include the plan/ticket link, dependency, exact validation, provider spend, migration compatibility and rollback. Push/open actions occur when assigned to implement/publish the ticket; this planning task has created no GitHub issues or PRs.

When the base PR merges, retarget the next PR to `main`, update its actual base and rerun applicable checks. Rebase only within the repository's Git authorization rules; never rewrite a shared branch or merge one's own PR. An inactive intermediate slice is acceptable only when its controls explain the unavailable dependency and its tests prove no unconsumed paid intent can escape.

## Shared implementation rules

- Every ticket uses repository `AGENTS.md`, nearest app instructions and the [permanent source hierarchy](../../../AGENTS.md). SQL migrations remain the sole DDL authority. Preserve public package exports and server boundaries.
- New proposed database names and event names are defined by the owning ticket and copied into permanent architecture docs when accepted. Add grants, RLS/default deny, worker-versus-Member permissions, revision compatibility, Prisma projection, backup classification and pgTAP with every schema change.
- IDs-only events and sanitized step results are mandatory. Rehydrate query, profiles, rubric, claims and provider responses inside a sensitive operation. No calls inside database transactions. No raw provider error or candidate data in logs, traces or Sentry.
- Whole-attempt settlement includes business evidence and effect/usage evidence atomically. A generic effect helper that commits these separately does not meet the ticket.
- Public controls are active-Member-pair checked. A browser lock, old preflight, copied UUID or hidden field cannot authorize a run, override or paid retry.
- No contact fields in A's field projection or scoring prompt. No global person name as a dedupe key. No historical evaluation rewrite after profile/Strategy refresh.
- UI uses existing primitives, semantic tokens, translations in `apps/web/messages/en.json`, keyboard/focus support, reduced motion and explicit pending/empty/partial/error states.
- A5 does not require the Slack channel, warmed mailbox or campaign launch gate. These are later publication/outreach prerequisites.

## Validation required on each ticket

Use Node `24.19.0` and pnpm `11.24.0`. Commands below exist at the verified base. Tests named as new files inside tickets are deliverables, not already existing commands.

| Gate                  | Existing command                                                                                                                                                                                                                                                                         | Applies                                                                                    |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Narrow package checks | `pnpm --filter @provena/contracts test`, `pnpm --filter @provena/domain test`, `pnpm --filter @provena/application test`, `pnpm --filter @provena/integrations test`, `pnpm --filter @provena/database test`, `pnpm --filter @provena/workflows test`, `pnpm --filter @provena/web test` | Changed packages; developers may pass supported test-file filters                          |
| Repository            | `pnpm check`                                                                                                                                                                                                                                                                             | Every code ticket                                                                          |
| Database/workflow     | `pnpm check:foundation`                                                                                                                                                                                                                                                                  | Database, jobs, protected commands, dispatcher or recovery changes                         |
| Browser               | `pnpm test:e2e`                                                                                                                                                                                                                                                                          | User-visible behavior; inspect affected desktop/mobile states                              |
| Backup/recovery       | `pnpm backup:recovery:smoke`                                                                                                                                                                                                                                                             | Backup inventory or recovery tooling changes; run before browser fixtures or after a reset |
| Docs                  | `pnpm exec prettier <touched-markdown-paths> --write`; `git diff --check`                                                                                                                                                                                                                | Every ticket's documentation                                                               |
| Remote                | `bash scripts/codex/ci-status.sh PR_NUMBER`                                                                                                                                                                                                                                              | After publishing, inspect `CI` and `Database` at the exact PR head                         |

Foundation resets shared local state. Serialize it with browser/runtime tests across contributors. A missing Docker runtime is an environment limitation, not permission to bypass SQL tests; use the documented GitHub lane and attribute its results accurately. Inspect production builds for accidental key/import/provider activation. Synthetic fakes remain the only providers used by default in CI.

## Concurrency and ownership handoffs

| Resource                                                         | Tickets / seam                            | Rule                                                                                                           |
| ---------------------------------------------------------------- | ----------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Strategy domain/contracts, SQL validators, prompts, editors      | 01, 03, 04, 12, 13                        | A owns; semantic changes must update every writer/reader/conformance executor together                         |
| Shared Crust transport, connection config and discovery          | 02, 06, 11, 15; B contact work            | A integrates; B reviews preservation of existing public contact APIs, proof meanings and billing stop          |
| Contact safety, messages and Person lock order                   | 07, 11; B sending/publication/suppression | Reviewed SQL read/helper seam; preserve Company → Person/descendant ordering and B send-time guard             |
| Outbox registry/SQL lanes/runtime route                          | 05–09, 11–13                              | One owner per event; tests prove pairwise dispatcher exclusion                                                 |
| Migrations/revision/generated Prisma/catalogues                  | Every persistence ticket                  | Serialize migration allocation and rebase/reverify revision; no edited historical migration                    |
| Local ports 3000/3001/8288/54321–54324, Docker and test database | 02 onward                                 | One test owner at a time; no destructive parallel resets; stop only owned processes                            |
| AI prompt registry/config/usage evidence                         | 08, 12, 13, 15                            | Pin immutable prompt and model/rate policy; no seeded active prompt or new paid call merely from setting a key |

Ticket handoff must report: actual base/head SHA; files and contract versions; exact narrow/full/remote checks; accepted failure states; known account gaps; provider calls and cost, including unknown cost; rollback limits; next ticket. A downstream developer must not infer completion from a merged migration or a screenshot alone.

## Rollout and recovery

1. **Contract and compatibility:** land reviewed contracts, capability discovery and compiler. Old Strategy history remains readable. Semantic repairs append new versions and require approval.
2. **Inactive operational slice:** land run/ingestion/scoring/import/proposal producers with explicit unavailable composition until their consumers and full acceptance are ready. Preserve outstanding outbox work under rollback.
3. **Provider-free acceptance:** run all workflows with injected fakes against local PostgreSQL and Inngest. Verify complete new-Role and second-run journeys.
4. **Bounded account acceptance:** use the actual workflows-selected account only after reviewing the concrete canary and authorized spend. Record real search and AI quality, missing fields, billing and latency. The MCP account is comparison evidence, not proof of the deployed credential.
5. **Environment activation:** an environment owner follows A5-15's runbook to enable the reviewed prompts/capabilities, verify migrations/workers before UI entry points, and run a small pilot. Hosted deployment/DB writes/account upgrades remain separate explicit actions.

Rollback stops new intent/paid admission first; outstanding admitted effects remain recoverable. Never drop immutable profile/evaluation/attempt history, reset a billing stop, erase ambiguous calls or decrement spend reservations to force a restart. Restore a compatible deployable or ship a forward fix. A cancelled run retains its results and its real usage. B's contact lane and Instantly reconciliation remain independently operable.

## Validation evidence and progress

| Scope                               | Result as of planning                                                                                                              |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Repository inspection               | Current source, migrations, tests, PRD, BUILD_PLAN and contracts read at the recorded base                                         |
| Provider research                   | Current official docs and free MCP tool/schema/account reads; no candidate search, profile/contact lookup or OpenAI call performed |
| Implementation tests / hosted state | Not run or activated by this plan; acceptance is assigned to the tickets                                                           |
| Planning artifact verification      | Formatting, local path/link verification and whitespace review are recorded in the task handoff                                    |

Completion requires all fifteen tickets' checkboxes and stack CI evidence, successful bounded account acceptance, reconciled permanent documentation, and an explicit A6/B handoff. Mark the plan `Done` only then. If an account grant or canary cannot pass, leave that ticket blocked with its exact evidence; do not relabel fixtures or unavailable evidence as a completed integration.

### Planning review record

Three independent source audits reviewed Strategy compatibility, A5 product requirements, and shared provider/workflow infrastructure. Their document review corrections are incorporated: description correlation gating, separate filter/request hashes, sparse-evidence visibility, precise budget increments, token-lock ordering, bounded import ambiguity, completion-revision invalidation, explicit proposal provenance and feedback's exact self-event exemption.

Planning verification used Node `24.19.0` and pnpm `11.24.0`: Prettier on the nineteen touched Markdown files, local-link verification, all fifteen predecessor/dependency checks, and whitespace review. No product-code tests, paid provider calls, database mutations, GitHub issue creation or feature implementation are represented by this planning evidence.

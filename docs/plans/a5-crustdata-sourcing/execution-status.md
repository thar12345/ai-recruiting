# A5 execution status

This is the resumable ledger for the sequential A5 stack. A row is complete only
after its branch is published, the PR targets the immediate predecessor, and the
required `CI` and `Database` checks are green at the recorded head. The plan's
target architecture is not evidence that a product path is live.

| Ticket | State       | Branch                               | Actual base / PR base                               | Head    | PR      | Validation and blockers                                                                                                              |
| ------ | ----------- | ------------------------------------ | --------------------------------------------------- | ------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| A5-01  | In progress | `codex/a5-01-sourcing-contracts`     | `15152c5d6797e972de5e3e0d079eb39c8793f9a0` / `main` | pending | pending | Contract-only. Free selected-workflows probe: `provider_not_configured`; zero HTTP/paid calls. URL lookup cardinality/cost unproved. |
| A5-02  | Planned     | `codex/a5-02-crust-capabilities`     | A5-01 head / `codex/a5-01-sourcing-contracts`       | pending | pending | Must preserve B contact discovery and prove A-owned endpoint/rate semantics.                                                         |
| A5-03  | Planned     | `codex/a5-03-strategy-compiler`      | A5-02 head / `codex/a5-02-crust-capabilities`       | pending | pending | Pure compiler; no provider call.                                                                                                     |
| A5-04  | Planned     | `codex/a5-04-strategy-compatibility` | A5-03 head / `codex/a5-03-strategy-compiler`        | pending | pending | Semantic repair appends and re-reviews; no historical reinterpretation.                                                              |
| A5-05  | Planned     | `codex/a5-05-request-sourcing-run`   | A5-04 head / `codex/a5-04-strategy-compatibility`   | pending | pending | Inactive until consumers and acceptance are present.                                                                                 |
| A5-06  | Planned     | `codex/a5-06-search-retrieval`       | A5-05 head / `codex/a5-05-request-sourcing-run`     | pending | pending | One bounded search request, durable receipt, no automatic paging/backfill.                                                           |
| A5-07  | Planned     | `codex/a5-07-safe-surfacing`         | A5-06 head / `codex/a5-06-search-retrieval`         | pending | pending | B-owned suppression/contact review required.                                                                                         |
| A5-08  | Planned     | `codex/a5-08-candidate-scoring`      | A5-07 head / `codex/a5-07-safe-surfacing`           | pending | pending | Model and dated rate card must be pinned before paid admission.                                                                      |
| A5-09  | Planned     | `codex/a5-09-batch-recovery`         | A5-08 head / `codex/a5-08-candidate-scoring`        | pending | pending | Recovery cannot authorize another paid request.                                                                                      |
| A5-10  | Planned     | `codex/a5-10-run-results`            | A5-09 head / `codex/a5-09-batch-recovery`           | pending | pending | Read-only A6 handoff; no fixture review action.                                                                                      |
| A5-11  | Planned     | `codex/a5-11-candidate-imports`      | A5-10 head / `codex/a5-10-run-results`              | pending | pending | URL-only lookup stays blocked until total result/cost is bounded.                                                                    |
| A5-12  | Planned     | `codex/a5-12-expansion`              | A5-11 head / `codex/a5-11-candidate-imports`        | pending | pending | Human confirmation required; no silent relaxation.                                                                                   |
| A5-13  | Planned     | `codex/a5-13-feedback-review`        | A5-12 head / `codex/a5-12-expansion`                | pending | pending | Implements the narrow accepted pre-run feedback prerequisite.                                                                        |
| A5-14  | Planned     | `codex/a5-14-workflow-acceptance`    | A5-13 head / `codex/a5-13-feedback-review`          | pending | pending | Provider-free PostgreSQL/Inngest acceptance and staged concurrency evidence.                                                         |
| A5-15  | Planned     | `codex/a5-15-account-acceptance`     | A5-14 head / `codex/a5-14-workflow-acceptance`      | pending | pending | Bounded paid canaries require reviewed request/cost and explicit authorization; no hosted activation.                                |

## Current evidence

- Repository base: remote `main` at
  `15152c5d6797e972de5e3e0d079eb39c8793f9a0`, reverified 2026-09-07.
- Required toolchain: Node `24.19.0`, pnpm `11.24.0`.
- A5-01 has made no database mutation, hosted change, search, profile lookup,
  contact enrichment, scoring-model request or outreach action.
- A5-01 free discovery at `2026-09-07T23:08:00Z` returned
  `provider_not_configured` before HTTP. Selected-workflows Search/Profile
  grants and rates remain a release blocker, not inferred from MCP metadata.
- The connected MCP account's dated metadata and the workflows-selected
  credential are distinct evidence until explicitly reconciled.

Update this file on the stack tip after every published PR, rebase, retarget,
meaningful CI result, provider probe or newly discovered blocker.

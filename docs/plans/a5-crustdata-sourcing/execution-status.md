# A5 execution status

This is the resumable ledger for the sequential A5 stack. A row is complete only
after its branch is published, the PR targets the immediate predecessor, and the
required `CI` and `Database` checks are green at the recorded head. The plan's
target architecture is not evidence that a product path is live.

| Ticket | State     | Branch                               | Actual base / PR base                                                         | Head                                       | PR                                                         | Validation and blockers                                                                                                                                                                                                                                     |
| ------ | --------- | ------------------------------------ | ----------------------------------------------------------------------------- | ------------------------------------------ | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A5-01  | Complete  | `codex/a5-01-sourcing-contracts`     | `64edd0cd2b6bf1c853035ab7c96aa742b2de64ed` / `main`                           | `10962e9f660ddaa0fe57d4d3728c2b99a2207044` | [#325](https://github.com/provena-eng/provena-os/pull/325) | Contract-only. CI `34195916005` and Database `34195915995` passed at the exact rebased head. Free selected-workflows probe: `provider_not_configured`; zero HTTP/paid calls. URL lookup cardinality/cost unproved.                                          |
| A5-02  | Complete  | `codex/a5-02-crust-capabilities`     | `10962e9f660ddaa0fe57d4d3728c2b99a2207044` / `codex/a5-01-sourcing-contracts` | `4de5ba7b60c2dc4555455144dd89c4c117daf26d` | [#339](https://github.com/provena-eng/provena-os/pull/339) | CI `34201697584` and Database `34201697685` passed at the exact amended head. The ownership-scoped provider-free workflow cleanup fixed the isolated backup-smoke contamination exposed by initial failed Database run `34200246825`; zero HTTP/paid calls. |
| A5-03  | In review | `codex/a5-03-strategy-compiler`      | `4de5ba7b60c2dc4555455144dd89c4c117daf26d` / `codex/a5-02-crust-capabilities` | pending exact-head checks                  | [#340](https://github.com/provena-eng/provena-os/pull/340) | Pure compiler and request builder. Three V1 `current_role_description` modes refuse as `strategy_requires_compatibility_review`; A5-04 owns the V2 semantic repair. Zero provider calls.                                                                    |
| A5-04  | Planned   | `codex/a5-04-strategy-compatibility` | A5-03 head / `codex/a5-03-strategy-compiler`                                  | pending                                    | pending                                                    | Semantic repair appends and re-reviews; no historical reinterpretation.                                                                                                                                                                                     |
| A5-05  | Planned   | `codex/a5-05-request-sourcing-run`   | A5-04 head / `codex/a5-04-strategy-compatibility`                             | pending                                    | pending                                                    | Inactive until consumers and acceptance are present.                                                                                                                                                                                                        |
| A5-06  | Planned   | `codex/a5-06-search-retrieval`       | A5-05 head / `codex/a5-05-request-sourcing-run`                               | pending                                    | pending                                                    | One bounded search request, durable receipt, no automatic paging/backfill.                                                                                                                                                                                  |
| A5-07  | Planned   | `codex/a5-07-safe-surfacing`         | A5-06 head / `codex/a5-06-search-retrieval`                                   | pending                                    | pending                                                    | B-owned suppression/contact review required.                                                                                                                                                                                                                |
| A5-08  | Planned   | `codex/a5-08-candidate-scoring`      | A5-07 head / `codex/a5-07-safe-surfacing`                                     | pending                                    | pending                                                    | Model and dated rate card must be pinned before paid admission.                                                                                                                                                                                             |
| A5-09  | Planned   | `codex/a5-09-batch-recovery`         | A5-08 head / `codex/a5-08-candidate-scoring`                                  | pending                                    | pending                                                    | Recovery cannot authorize another paid request.                                                                                                                                                                                                             |
| A5-10  | Planned   | `codex/a5-10-run-results`            | A5-09 head / `codex/a5-09-batch-recovery`                                     | pending                                    | pending                                                    | Read-only A6 handoff; no fixture review action.                                                                                                                                                                                                             |
| A5-11  | Planned   | `codex/a5-11-candidate-imports`      | A5-10 head / `codex/a5-10-run-results`                                        | pending                                    | pending                                                    | URL-only lookup stays blocked until total result/cost is bounded.                                                                                                                                                                                           |
| A5-12  | Planned   | `codex/a5-12-expansion`              | A5-11 head / `codex/a5-11-candidate-imports`                                  | pending                                    | pending                                                    | Human confirmation required; no silent relaxation.                                                                                                                                                                                                          |
| A5-13  | Planned   | `codex/a5-13-feedback-review`        | A5-12 head / `codex/a5-12-expansion`                                          | pending                                    | pending                                                    | Implements the narrow accepted pre-run feedback prerequisite.                                                                                                                                                                                               |
| A5-14  | Planned   | `codex/a5-14-workflow-acceptance`    | A5-13 head / `codex/a5-13-feedback-review`                                    | pending                                    | pending                                                    | Provider-free PostgreSQL/Inngest acceptance and staged concurrency evidence.                                                                                                                                                                                |
| A5-15  | Planned   | `codex/a5-15-account-acceptance`     | A5-14 head / `codex/a5-14-workflow-acceptance`                                | pending                                    | pending                                                    | Bounded paid canaries require reviewed request/cost and explicit authorization; no hosted activation.                                                                                                                                                       |

## Current evidence

- Repository base: remote `main` at
  `64edd0cd2b6bf1c853035ab7c96aa742b2de64ed`, reverified 2026-09-08. A5-01
  was rebased onto this commit before its exact-head checks passed.
- Required toolchain: Node `24.19.0`, pnpm `11.24.0`.
- A5-01 made no database mutation, hosted change, search, profile lookup,
  contact enrichment, scoring-model request or outreach action.
- A5-01 free discovery at `2026-09-07T23:08:00Z` returned
  `provider_not_configured` before HTTP. Selected-workflows Search/Profile
  grants and rates remain a release blocker, not inferred from MCP metadata.
- The connected MCP account's dated metadata and the workflows-selected
  credential are distinct evidence until explicitly reconciled.
- A5-02 exact-tree local validation passed `pnpm check:foundation` (61 pgTAP
  files and 2,592 assertions, 1,211 script tests, all package tests, both
  production builds and the provider-free workflow integration smoke),
  `pnpm test:e2e` (162 production, 1 development and 12 publish-harness
  scenarios), and `pnpm backup:recovery:smoke` after a clean local reset. The
  workflow smoke selected the unavailable Crust port and made zero HTTP or paid
  provider calls. The replay preserved main's `20260907221500` minimum runtime
  floor and added A5-02 at revision `20260908020500`. Exact amended head
  `4de5ba7b60c2dc4555455144dd89c4c117daf26d` passed remote CI `34201697584`
  and Database `34201697685`.
- PR #339's initial Database run `34200246825` passed migrations, access,
  pgTAP, drift and the workflow smoke, then found that the smoke's local fixture
  had retained its settled `crust_token_rate_gate` singleton before the isolated
  backup fixture. The cleanup now requires an initially empty gate, quiescent
  servers, settled discovery, no cooldown, no future pacing and no A/B attempt
  liabilities before deleting that test-owned row. `pnpm test:scripts`,
  `pnpm test:integration` followed immediately by
  `pnpm backup:recovery:smoke`, targeted lint and script typecheck all pass.
- A5-03 currently passes all contracts tests (132), all application tests
  (925), all testkit tests (216), and the three corresponding package
  typechecks, plus full `pnpm check` including 1,211 script tests, every package
  suite and both provider-free production builds. Its supported golden corpus
  compiles to committed exact hashes; description all-words, phrase and
  exclusion inputs are retained as explicit compatibility-review vectors for
  A5-04 rather than guessed V1 execution.
- A5-03 is published as stacked PR #340 against
  `codex/a5-02-crust-capabilities`. Its exact final review head and required
  workflow runs remain pending until this ledger update is included.

Update this file on the stack tip after every published PR, rebase, retarget,
meaningful CI result, provider probe or newly discovered blocker.

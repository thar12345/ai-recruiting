# A5-15 implementation and acceptance handoff

**Status:** source implemented, local validation complete and published as
[PR #377](https://github.com/provena-eng/provena-os/pull/377). A15 GitHub checks
are pending at publication. The overall plan remains **In progress** because live
acceptance is not complete.

**Branch:** `codex/a5-15-account-acceptance`. **Immediate base:**
`codex/a5-14-workflow-acceptance` at
`8e4d5a4915e856f53d842608d7d3d885ed540f7a`,
[PR #374](https://github.com/provena-eng/provena-os/pull/374).

## Review stack and source identity

A5-01 through A5-14 are published as a predecessor-based PR stack. All 28
CI/Database runs passed at their audited heads; the [execution ledger](execution-status.md)
and [dated stack audit](evidence/a5-15/pr-stack-audit.md) contain the exact PRs,
heads, bases and run links. No merge-conflict cleanup or hosted release was
performed. The original [A5-13 handoff](A5-13-HANDOFF.md) is historical; use this
handoff and the ledger for current status.

A15's immutable implementation source SHA is
`f45fe9bd8dd42adbaf948179f6b508050bac5106`. This documentation follow-up changes no
runtime source. Final GitHub checks identify the final evidence head in
[PR #377](https://github.com/provena-eng/provena-os/pull/377). A canary must use its actual
clean execution HEAD, so a source-pinned canary at an earlier implementation SHA
requires a checkout of that exact commit.

## Implemented boundary

A15 adds default-off production Search/import composition, scorer-before-Search
admission, retained import billing/recovery and explicit stored-match selection
without a second lookup. It also adds bounded categorical preflight with durable
late-billing evidence, separate expansion/feedback cost reservations, exact
reviewed compact prompt schemas and one priced expansion replacement. The
[activation packet](canary-and-activation.md) owns request shapes, bounds,
credential/source guards, release order and recovery procedures.

## Validation and actual provider activity

The [A15 evidence record](evidence/a5-15/README.md) contains passing repository
checks, SQL/access/concurrency/drift, clean backup recovery and the extended
local Inngest/browser journey. That journey preserves the 300/200 durable restart
and proves stored ambiguity selection, zero extra lookups, one score and recovery
from one lost acknowledgement. It also covers expansion, feedback and the second
Run. The full browser suite passed all 180 tests: 167 production, one development
and 12 publish, including the complete journey again in 4.1 minutes. Final helper
TypeScript, lint, dependency and architecture checks passed; the synthetic
screenshot was inspected again.

Exactly two free selected-workflows metadata requests were made; see the dated
[account observation](account-acceptance.md). No paid Search/import/model or URL
lookup, hosted activation, account upgrade, real outreach or full-batch purchase
occurred. Prompts and capability gates remain inactive by default.

## Exact remaining acceptance

- Account isolation is not established while aggregate token-wide RPM is
  unreported. Other consumers have not been excluded, and the manual canaries
  do not acquire the production database gate. Existing task authorization does
  not prove this factual prerequisite.
- Paid Search semantics/billing, actual model execution and operator-reviewed
  sparse-cohort usefulness remain unproved. Synthetic/local success cannot
  establish them.
- A real bounded name/company ambiguity case and a provider-enforced URL
  total-match/cost ceiling remain unproved. URL-only lookup stays blocked.
- The target hosted Inngest plan/registration allowance and deployment acceptance
  remain unproved; local runtime registration is separate evidence.

The [A5-15 ticket](tickets/A5-15.md) keeps those acceptance criteria open.
Complete exact-head GitHub checks, then retain these external
blockers until supported evidence resolves them. A6 owns the full candidate
review/decision experience; Engineer B retains publication, contact enrichment
and sending. Nothing in this handoff activates those paths.

# Local AI enablement — exact PR order

Status: `Superseded`. This is the original proposed order from the
[implementation plan](./plan.md), whose archive notice links merged acceptance
and current documentation. Rows preserve planned branches and dependencies,
not actual PR identities or outstanding work. At the 2026-09-04 planning
baseline, all tickets were planned and no issues, branches or PRs had been
created by the planning task. The user-confirmed scope was **JD ingestion,
Role Brain, Company Brain and Strategy**. This index contains **18 sequential
PR tickets** and ends at A15. Slack integration and all other future-feature
work are outside this plan, not prerequisites or later phases.

Every row targets the immediately preceding row's branch. A01 starts from
`main` at the verified plan base, reconciled before work. Future base SHAs are
unassigned until the predecessor exists. Record actual SHA/PR/status in the
linked ticket; this table is navigation, not a second status ledger. Lettered
IDs are separate small PRs, not substeps inside a large PR.

Target 300–700 handcrafted changed lines per PR, including tests and docs;
more than 1,000 requires further named sequential splitting before work.
Reconcile equivalent newly merged work through verification, without rewriting
it or duplicating another owner's implementation.

## Current-feature enablement — 18 tickets

| Order | Ticket and outcome                                                                                                                                      | Base ticket | Branch                                       |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- | -------------------------------------------- |
| 1     | [A01 — Publish Company Brain retry and recovery events](./core-tickets.md#a01--publish-company-brain-retry-and-recovery-events)                         | main        | `fix/company-brain-causal-retries`           |
| 2     | [A02 — Explain local AI readiness without changing it](./core-tickets.md#a02--explain-local-ai-readiness-without-changing-it)                           | A01         | `feat/local-ai-status`                       |
| 3     | [A03 — Prepare local configuration and backlog handling](./core-tickets.md#a03--prepare-local-configuration-and-backlog-handling)                       | A02         | `feat/local-ai-configuration`                |
| 4     | [A03a — Isolate routine test runtimes from provider credentials](./core-tickets.md#a03a--isolate-routine-test-runtimes-from-provider-credentials)       | A03         | `fix/local-ai-test-credential-isolation`     |
| 5     | [A04 — Establish provider-free evaluation cases and scoring](./core-tickets.md#a04--establish-provider-free-evaluation-cases-and-scoring)               | A03a        | `test/local-ai-evaluation-baseline`          |
| 6     | [A05 — Make provider failures actionable without exposing them](./core-tickets.md#a05--make-provider-failures-actionable-without-exposing-them)         | A04         | `fix/ai-provider-failure-classification`     |
| 7     | [A06 — Prepare exact Role Brain extraction requests](./core-tickets.md#a06--prepare-exact-role-brain-extraction-requests)                               | A05         | `fix/role-brain-provider-compatibility`      |
| 8     | [A06a — Recover superseded or abandoned initial extraction](./core-tickets.md#a06a--recover-superseded-or-abandoned-initial-extraction)                 | A06         | `fix/role-brain-generation-recovery`         |
| 9     | [A07 — Prepare weekly transcript diffs and review recovery](./core-tickets.md#a07--prepare-weekly-transcript-diffs-and-review-recovery)                 | A06a        | `fix/role-brain-diff-provider-compatibility` |
| 10    | [A07a — Recover abandoned transcript diffs with exact-base retries](./core-tickets.md#a07a--recover-abandoned-transcript-diffs-with-exact-base-retries) | A07         | `fix/role-brain-diff-recovery`               |
| 11    | [A08 — Prepare Company Brain initial research and retry](./core-tickets.md#a08--prepare-company-brain-initial-research-and-retry)                       | A07a        | `fix/company-brain-research-compatibility`   |
| 12    | [A09 — Preserve human Company facts during refresh](./core-tickets.md#a09--preserve-human-company-facts-during-refresh)                                 | A08         | `test/company-brain-refresh-lifecycle`       |
| 13    | [A10 — Author guarded local prompt activation](./core-tickets.md#a10--author-guarded-local-prompt-activation)                                           | A09         | `feat/local-ai-prompt-activation`            |
| 14    | [A11 — Prepare Strategy generation and exact approval](./core-tickets.md#a11--prepare-strategy-generation-and-exact-approval)                           | A10         | `fix/strategy-generation-provider-readiness` |
| 15    | [A12 — Prepare Strategy answers and confirmation-only proposals](./core-tickets.md#a12--prepare-strategy-answers-and-confirmation-only-proposals)       | A11         | `fix/strategy-agent-provider-readiness`      |
| 16    | [A13 — Verify JD retrieval reaches storage without AI](./core-tickets.md#a13--verify-jd-retrieval-reaches-storage-without-ai)                           | A12         | `test/jd-intake-storage-acceptance`          |
| 17    | [A14 — Add and execute a bounded account canary](./core-tickets.md#a14--add-and-execute-a-bounded-account-canary)                                       | A13         | `test/local-ai-account-canary`               |
| 18    | [A15 — Accept the merged-feature local journey](./core-tickets.md#a15--accept-the-merged-feature-local-journey)                                         | A14         | `test/local-ai-merged-acceptance`            |

## Human entry gates

Read [H0–H4](./prerequisites.md) before the dependent ticket. H0 assigns owners
for the confirmed scope; H1 establishes the local coding environment. H2/H3/H4
govern the account, bounded paid execution and guarded local activation at their
stated boundaries. No Slack app, key, workspace, channel, workflow or handoff is
required. No Crust, Instantly or HeyReach account is required either.

A15 is final acceptance for the complete scope of this plan. The actual order
after a size-driven split must be updated here and in the successor before
creating that branch. Re-verify references when merged work changes the
predecessor. No code, database reset, provider call, activation, Git write or
deployment is authorized merely by this index.

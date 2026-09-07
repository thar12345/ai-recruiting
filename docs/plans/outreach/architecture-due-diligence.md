# Outreach architecture due diligence

**Current disposition — 2026-09-06:** the owner subsequently accepted the reviewed
architecture baseline and requested delivery plans plus Linear tracking. See
[execution-plan.md](./execution-plan.md) for the new main baseline, ticket graph,
validation and remaining release gates. The report below is the earlier review
record: its then-unsigned status, SHA, suite numbers and validation counts are
historical, not the current delivery status.

**Status:** Corrective planning review, 2026-09-06. Publish and Contact Enrichment
architectures are revision 4; Sending is revision 4.1. All remain unsigned.
Requirements/screens retain their signoff with dated clarifications and the
owner-approved S2 amendment. The campaign-limit backstop is now the selected
direction; **provider proof is still required before activation**.
No delivery plan or tracking issue has been created. This ledger supersedes
prior ready-to-build summaries for the current revisions, not historical reports.

## Method and evidence boundary

The first pass reviewed each slice against settled decisions, final requirements
and screens, checked SQL/application/workflow/UI code, and dated provider
findings. A fresh architecture challenge independently traced Publish replay,
Storage deletion and gate/suppression races; the three owners then reconciled
shared locks, recovery and reader contracts. Sending accounting claims were
challenged with five synthetic counterexamples and public primary provider
documentation. The authors folded repairs into their own architecture and
companion documents; [alignment revision 3.1](./arch-alignment.md) owns the combined
migration/contract picture. This is planning validation, not execution of the
proposed system or full proof of its future lock graph.

Repository evidence was read on planning HEAD
`85a64d4e4e4cef563d443efb66ab2736d7d7ed83` on 2026-09-06; authors retain their
underlying implementation baseline `5f00f87`. Current behavior is owned by the
[root README](../../../README.md) and [repository instructions](../../../AGENTS.md):
Publish/enrichment/send/reply paths proposed here are not live. The checked
[migration](../../../supabase/migrations/20260902004107_role_owned_sending.sql)
initializes the policy to **15/mailbox/day**, then drops the column default.
The settled **30** target and ramp are assigned to proposed migration8. The
hosted policy row was not inspected. Neither value is currently enforced by a
checked send path, because nothing sends. Baseline tables and generic effect/outbox helpers
are foundations, not completed workflows. Checked Triage still renders fixtures.

## Findings and corrective contracts

These are repaired **plans**, not implemented fixes. Detailed requirements,
validation cases and residuals stay in each linked architecture.

| Finding                                                                                                                           | Corrective contract and canonical owner                                                                                                                                                                                                                                                                                        |
| --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Export replay could overwrite/delete committed bytes; lost commit response looked like rollback                                   | [Publish §3.7](../publish/architecture.md): request identity separate from fresh artifact UUID, protected replay first, immutable upload, no Member UPDATE/DELETE and no action cleanup, serialized commit/recheck. Unreferenced uploads remain inaccessible residue; no sweeper promised.                                     |
| Publish gates/replay and overlapping export selections were unsynchronized; null/null review could pass                           | [Publish §5 and §3.7](../publish/architecture.md): Company/Role/Brain/campaign locks, replay before mutable predicates, complete non-null review operand and fresh eligibility after waits. No new browser lock-version API.                                                                                                   |
| Forward normalization did not repair suppression's exact first-match reverse lookup                                               | [Publish §3.1](../publish/architecture.md) and [alignment §2](./arch-alignment.md#2-shared-contracts-owned-once): shared forward/reverse helpers cover every normalized matching Person; suppression replacement1→2→11 preserves Company scope. No identity backfill or merge.                                                 |
| Independent reads could mix incompatible member/batch/facet totals                                                                | [Publish §3.5](../publish/architecture.md): same-handle REPEATABLE READ READ ONLY coordinator, sequential protected reads, SAVEPOINT failure isolation, summary independent of page rows. Optional unavailable facets remain explicit.                                                                                         |
| Lost fanout, lifecycle holds and exhausted work could remain pending without a reachable Retry                                    | [Enrichment §§3.1–3.4](../contact-enrichment/architecture.md): durable generation/work state, bounded no-claim child recovery, factual retry eligibility, exact-generation action and replay-before-halt-clear. Fifteen-minute ordinary slowness is not failure.                                                               |
| Scheduling throttle did not bound actual retry calls, cost ledger conflated no-call work, and resume bypassed fresh safety checks | [Enrichment §§3.1–3.3](../contact-enrichment/architecture.md): singleton current-call permit, durable spacing/cooldown/publication order, one ambiguity replacement per generation, rolling budget, work-only refusals and checks before every fresh dispatch. No SQL/network overlap; no external exactly-once billing claim. |
| Wire/status/entitlement assumptions and paid-completion hit selection were incorrect                                              | [Enrichment §3.3](../contact-enrichment/architecture.md): correct singleton wire contract and required field entitlement, safe metadata on errors, current deliverable observations determine a paid hit. Reuse remains a separate freshness path; protected old verified rows cannot fabricate a new hit.                     |
| Global bounce replay could skip another membership; metrics could conceal unknown cost                                            | [Enrichment §§3.6–3.7](../contact-enrichment/architecture.md): address fact separate from named-member receipt/projection, old-address guard, completed history preserved, explicit unknown-credit count and stable attempt-based denominator.                                                                                 |
| Release replay and absent-lead settlement lost intent or fabricated refusal                                                       | [Sending §3.2](../sending/architecture.md): frozen batch/items/hash and debit identity, recover every unfinished batch, distinguish not-observed from definitely-refused, complete-page evidence and retained add/cancel liability.                                                                                            |
| Shared effects had no claim fence; old activation could defeat a newer pause                                                      | [Sending §3.1](../sending/architecture.md): immutable transition inputs/hash, compatible shared token/generation extension, one durable per-provider-campaign mutation owner and desired-versus-observed state. A local token cannot cancel an in-flight HTTP request.                                                         |
| Lifetime stop keys broke stop→resume→stop; combined holds overwrote each other                                                    | [Sending §3.7](../sending/architecture.md): per-transition identity, scoped provider stop/resume and readback, orthogonal holds, unresolved-add cancellation preserved until proven settled.                                                                                                                                   |
| Contact UUID uniqueness did not establish provider address identity                                                               | [Sending §3.2](../sending/architecture.md): normalized mailbox/address ownership survives terminal history; mapping conflicts hold visibly instead of adopting someone else's provider lead.                                                                                                                                   |
| Terminal shortcuts discarded late facts; mutable copy pointers fabricated historical precision                                    | [Sending §3.6](../sending/architecture.md): durable fact/attribution staging, immutable serialization evidence, provisional conversation binding, full outbound recovery and separate state reducers. Unknown attribution stays unknown; exact history remains a required capability.                                          |
| Bounded scans could starve resources and an outbox receipt could hide an absent Triage consumer                                   | [Sending §§3.6/3.9](../sending/architecture.md): fair durable resource cursors and rate budgets; pending reply-classification handoffs require Triage acknowledgement/recovery and persisted UI.                                                                                                                               |

Storage's operation-specific policies and ownership rules support the immutable
artifact repair; private ownership alone is not deletion protection.
[Supabase access control](https://supabase.com/docs/guides/storage/security/access-control),
[object ownership](https://supabase.com/docs/guides/storage/security/ownership).
The shared SQL rank order follows PostgreSQL's conflict semantics and consistent
acquisition guidance; implementation must still trace every implicit/trigger lock
and run concurrent cases. [PostgreSQL explicit locking](https://www.postgresql.org/docs/current/explicit-locking.html).

## Remaining decisions and gates

| Boundary                              | What remains unresolved or unproven                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **S2 policy decision — resolved**     | Tharsihan approved the amendment on 2026-09-06: Provena chooses the mailbox/day allowance and the one-mailbox campaign all-email limit enforces it. The mailbox setting remains untouched. The former non-governing instruction is superseded; this is policy approval only, not whole-architecture signoff, implementation or authorization for provider actions.                                  |
| **Selected campaign-cap proof**       | The all-email daily limit is the day’s total allowance, never remaining headroom or the new-lead limit. Before activation, prove all-step/carry-over counting, reset timezone, same-day counter preservation, dated window expiry/reopening, stale controls and seven-zero-day ramp restart. Unknown or failed verification leaves sending inactive; policy approval does not supply that evidence. |
| **Complaint-source capability**       | No attributable complaint feed/resource/schema was established by checked code or the dated spike; the reviewed event inventory does not supply this proof. Keep measurement unavailable, never 0%, and do not claim complaint protection works. Vendor capability evidence is required; a generic unknown-event handler is insufficient.                                                           |
| **Exact outbound history**            | Required recovery must establish all sent messages, occurrence times and exact version/step/body association, including outages and delayed copy reevaluation. Nullable provider fields, lead `lastStep` and local serialization epochs alone do not prove it. Unknown coverage stays visible while the promise remains a gate.                                                                     |
| **Triage dependency**                 | No checked classifier consumer or persisted matched/Unmatched UI exists. Triage must implement consumer acknowledgement, backfill/recovery and truthful reads before candidate rollout is represented as end-to-end reply-ready. Pending recorded replies remain visible without a misleading fixture link.                                                                                         |
| **Crust entitlement/observation**     | Historical Phase A found the endpoint unavailable. Endpoint and required status-field entitlement, actual singleton response/status/billing behavior, URL canonicalization and cross-client licence scope still require authorized Phase B evidence. No credentials, call or account activation is part of this review.                                                                             |
| **Ordinary integration/pilot checks** | Exact runtime schemas/fakes, compatible effect-store composition, full SQL lock/trigger races, Storage replay/authorization, work/permit/fanout faults, webhook test, scoped resume/readback, closed-window zero release, campaign-sequences diff-before-resume and Owner A lifecycle adoption. Reassign stays disabled until step-N continuation is proven.                                        |
| **Release authority**                 | Architecture owner signoff and a later delivery plan/issue are outstanding. A bounded operator pilot may collect authorized evidence, but it does not waive mechanism/capability/dependency gates or certify candidate rollout. Real orders/sends and hosted changes require their separate explicit authorization.                                                                                 |

The selected control fields are described by
[Instantly Campaign Options](https://help.instantly.ai/en/articles/6222396-campaign-options)
and [Campaign schema](https://developer.instantly.ai/api-reference/schemas/campaign);
documentation alone does not establish the reset, reopen or expiry behavior this
system requires. Complaint capability must be checked against the
[webhook inventory](https://developer.instantly.ai/guides/webhook-events).
[Email listing](https://developer.instantly.ai/api-reference/email/list-email)
and its [nullable resource schema](https://developer.instantly.ai/api-reference/schemas/email)
are recovery inputs, not proof every historical association is recoverable.
[Crust Contact Enrich](https://docs.crustdata.com/person-docs/contact/enrich) and
[field permissions](https://docs.crustdata.com/general/permissions) define its
planned boundary; [the dated probe](./crust-probe-findings.md) owns account evidence.

## Final independent consistency check

A fresh validator rechecked the repaired contracts against the signed companions,
binding order, selective diffs, checked SQL and primary provider documentation.
It found and rechecked four final repairs: recovery now starts from canonical
batch/outbox evidence even before any work row exists; batch Retry waits for
current work to settle and pins its failed/held subset; intentional re-drives
use durable delivery ordinals; shared ordering uses the actual `confirmed_at`
batch field and deterministic `(created_at,id)` enrollment selection. See
[Enrichment §§3.2/3.4/3.7](../contact-enrichment/architecture.md) and
[Sending §3.8](../sending/architecture.md). Inngest's
[24-hour event-id deduplication](https://www.inngest.com/docs/guides/handling-idempotency)
is why reusing the original transport id cannot implement a 15-minute re-drive.

No material planning contradiction remained in that recheck. All Enrichment
requirement/table-rule and signed screen IDs survived its rewrite. Shared
ownership, reader shape, recovery boundaries and newly added table obligations
agree. This is **planning consistency**, not product-owner signoff or proof that
the future SQL, provider controls or hosted workflow execute correctly. Every
capability/dependency gate above remains open; the subsequent owner-approved S2
choice is recorded above.

The subsequent independent S2 amendment review found no material residual in
the selected planning protocol. It checked the total allowance against remaining
headroom, counter preservation, one shared dated authorization path, renewal for
outstanding follow-ups without new candidates, and the distinct scopes of lead
and campaign holds. Sending revision 4.1 and alignment revision 3.1 agree. The
provider counting, reset, expiry/reopening and stale-control proof gates remain
open; the review does not authorize activation, a pilot or sending.

## Validation recorded

Five local synthetic accounting assertions were executed on 2026-09-06. They
exercise the superseded release calculation, not provider behavior or absent
Sending code:

| Hypothetical trace                                                                | Counterexample                                      |
| --------------------------------------------------------------------------------- | --------------------------------------------------- |
| Weekend-converged full-sequence follow-ups in the worked cohort                   | 36 due against cap 30                               |
| Sent follow-ups disappear from scheduled debt, then another release runs          | 40 physical sends permitted by the model against 30 |
| Yesterday's released step 1 carries into a fresh 30 today                         | 50 physical versus a misleading net 30              |
| Seven zero-send days restart the allowance while old follow-ups remain autonomous | 30 due against restarted 10                         |
| A resumed timing edit compresses two cohorts                                      | 40 due against 30                                   |

These are mathematical counterexamples to the proposed mechanism, **not observed
sends**. Corrected accounting/reservations are necessary planning repairs but do
not themselves prove a physical provider limit.

Document validation passed on 2026-09-06 using Node 24.19.0, pnpm 11.24.0 and
repository Prettier 3.9.6: scoped formatting and `git diff --check` passed; all
71 local links across all thirteen slice/shared documents resolved, including
two heading anchors. Migration positions remain exactly 1–13. The final independent check is recorded above; its remaining execution
and provider proof obligations are unchanged.
No runtime, database, browser, provider, hosted or paid-call test was run for
these documentation edits. Historical Instantly/Crust observations remain dated
and separate from newly browsed public documentation. Full synthetic SQL/worker/
browser cases specified in the architectures are future acceptance work.

No product code, migration, deployment, secret, provider account, Git history or
issue was changed by this due-diligence pass. The shared migration order remains
1–13 with pgTAP 36–49 and unchanged compatibility-floor positions. The S2 amendment is an explicit owner decision; remaining provider uncertainty
is recorded without treating that approval as evidence of behavior.

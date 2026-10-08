# ADR 0009: Chat-driven Sourcing owns meaning in the model and mechanism in code

- **Status:** Accepted
- **Date:** September 20, 2026
- **Decision owners:** Provena engineering and product

## Context

The autonomous Strategy and Sourcing engine (A4/A5) was removed in #497
because a single model call owned too much: it wrote weighted rubrics with
penalties, decided when a change applied, and produced Tiers no code could
independently check. Rebuilding Sourcing (F1-F13, PRO-251 to PRO-263,
`docs/plans/sourcing-chat.md`) needed a lasting split between what a language
model is trusted to decide and what deterministic code enforces, repeated
across five tool features (F8-F12) and a code-plus-judgement scoring pass
(F13). This ADR records the decisions that outlived any one feature rather
than letting each new tool re-litigate them.

## Decision

**The model proposes meaning; code owns the wire format, the diff, and every
blend.** `packages/integrations/src/sourcing-chat/openai-sourcing-chat.ts`
returns a candidate spec, a reply, and stated assumptions; it never writes to
`app.strategies` directly. `runSourcingChatTurn`
(`packages/application/src/sourcing-chat-turn.ts`) is the one place a
returned spec is validated, compiled through `compileSourcingSearch`, and
persisted -- an empty filter set included -- so a spec the F1 compiler cannot
compile is never stored no matter what the model returned. The F7 signal
scorer (`packages/application/src/sourcing-signal-scorer.ts`) and F13's
`sourcing-judgement-blend.ts` are pure, deterministic code: a signal
criterion's `0..1` fulfilment comes from a person's own job history, never an
AI call, and the high/medium/low 3/2/1 weighting, the `0..100` clamp and the
1-3 tier mapping are arithmetic no model output can skip or reweight. An AI
judge only ever returns one `met`/`partly`/`not`/`not_enough_evidence`
verdict per judgement criterion per profile; code turns that into a score.

**A company id is grounded by a tool or the base spec, never invented.**
Starting at F8, every `companyIds` entry a turn returns must already exist in
the base spec's own ids or among the ids that turn's own `resolve` (or,
transitively, `find_companies`, or a `web_search`-found name later confirmed
by `resolve`) calls actually returned. A name neither source confirms becomes
a stated assumption and a judgement criterion, never a fabricated id. A
tool-grounded id's parallel display value is overwritten with the tool's own
canonical name before the spec is ever persisted, because a company exclude
filter compiles to `company_name not_in` on that literal (see
**Consequences** below) and the exact string matters.

**Approval is a version pointer, never a boolean.**
`app.strategies.latest_approved_version_id` points at one exact version.
Editing the strategy -- a human chip removal or a completed chat turn -- never
clears that pointer directly; it simply stops matching the new current
version, and the launch/run gate shuts by arithmetic. The same shape governs
Outreach's campaign client-review pointer (`AGENTS.md`'s Role sending
section) and is treated here as the house pattern for "approval survives
until content changes," not a Sourcing-specific invention.

**A paid provider call is never retried automatically.** `preview_people`
and `find_companies` each spend their slot on dispatch, win or lose; a call
refused before it reaches the provider (a cap, invalid arguments, an
ungrounded company, an uncompilable draft, or the shared admission gate)
spends neither a slot nor a credit, but once dispatched it settles once. The
Crustdata professional-search call `execute-sourcing-run-v1` makes is
registered with `retries: 0`, and F13's judgement batches retry only through
their own bounded, in-step `runSourcingJudgementBatchWithRetries` (three
attempts, never an Inngest step retry), so a persisted step error can never
carry a profile or a criterion's text. An outcome whose settlement is
genuinely unknown is recorded as unknown, never replayed as if it had failed.

**PRO-296 amendment (September 23, 2026): profile judgement uses a durable,
closed retry budget.** This is a narrow exception for the existing F13
judgement capability, not an expansion of Crust search or chat-tool retries.
Each original cohort of at most twenty-five saved eligible results has at
most three claimed model attempts per evaluation job, including attempts
whose worker crashes or lease expires after dispatch. A token and lease fence
each attempt; a replay cannot reset the count or call the model again under
the old claim. Valid candidate evaluations from a partially invalid response
are retained atomically with safe diagnostics and measured usage, and later
claims contain only unresolved profiles. A structurally invalid or truncated
response can spend the remaining bounded attempts. After exhaustion the run
fails incomplete; only an explicit active-Member Retry scoring request starts
a new bounded evaluation job against the same saved profiles and strategy.
No repair calls Crust or enrichment, and no historical score, review decision
or publication is rewritten. The same profile and criterion content controls
on persisted step outputs and errors still apply.

**One tool per capability, with its own per-turn cap enforced in code, not by
the model.** Each of F8-F12 added exactly one function tool (`resolve`,
`preview_people`, `explore_values`, `find_companies`) or one built-in tool
(`web_search`), never a combined multi-purpose tool. `packages/application/src/sourcing-chat-tools.ts`'s
executor -- not the OpenAI adapter, and not the model -- owns every rule a
round must obey: strict argument validation, the shared eight-call/
twenty-five-query per-turn ceiling, each tool's own narrower cap
(`preview_people` three, `find_companies` one, `web_search` two), and
admission through the shared account-wide Crustdata rate gate. The adapter
owns only round mechanics (replaying prior rounds verbatim under
`store: false`, forcing a final round on caps or a deadline).

**A hosted search's evidence is the pages it consulted, not a citation
list.** `web_search_call.action.sources` -- normalized, deduped, capped at
ten -- are stored and rendered as "consulted sources," matching Company
Brain's own `consultedSources` semantics exactly. This is deliberately
coarser than a per-claim citation tying a sentence in the reply to a source:
this codebase cannot prove a hosted model tracks that finer attribution, so
it records only what it can prove -- that a page was read.

## Consequences

- `explore_values` ships with no `scope` parameter, `find_companies` ships
  with no `description`/semantic-search argument and one fixed sort, its row
  cap is 25 (not the adapter's own 50), and a company exclude filter compiles
  to `company_name not_in` by resolved display name, not a company-id
  exclusion -- see [Inngest and Integration Contracts](../INNGEST_AND_INTEGRATION_CONTRACTS.md)'s
  adapter ownership entries and `docs/plans/sourcing-chat.md`'s Known gaps for
  the full recorded evidence.
- A future sixth tool follows the same shape: one capability, offered only
  when its port is configured, with its own cap enforced by the executor and
  taught to the prompt in its own retire-then-activate version -- not folded
  into an existing tool's arguments.
- A judgement criterion's cost and latency are bounded per batch
  (twenty-five profiles, waves of four) independently of how many rows a run
  returns, so a 500-row run's worst case is a fixed multiple of a 100-row
  run's, not a new shape.
- Outside the exact F13 profile-judgement exception above, this ADR does not
  authorize a new automatic paid-call retry policy; "reconcile from evidence"
  and "retry the same call" remain different operations.
- The approval-pointer shape means a lasting product decision (e.g. "approval
  survives a specific class of edit") is expressed as what counts as "the
  current version," not as a new boolean column.

## Verification

F1's compiler, catalog, and diff are pinned by golden tests
(`packages/contracts/test`, `packages/application/test`). Each tool's
grounding, cap, and admission rules are proven by
`packages/application/test/sourcing-chat-tools.test.ts` and the capability
evaluation corpus in
`packages/integrations/test/sourcing-chat-evaluation.test.ts`. The signal
scorer and judgement blend are proven by golden vectors and
`packages/integrations/test/sourcing-profile-judgement-evaluation.test.ts`.
F14 (PRO-264, `docs/plans/sourcing-chat.md`) adds a guarded, owner-confirmed
local canary (`pnpm local:sourcing:canary`) proving reasoning-item replay
under `store: false` across a live tool loop and `web_search` beside function
tools against a real account; as of this ADR, that canary had been reviewed
in `preview` mode only. It was executed under S7 (PRO-306) on 2026-09-29, and
its results are recorded in ADR 0010 and `docs/plans/smart-sourcing-search.md`.

The checklist engine built on these rules, and the S7 (PRO-306) extension of the
canary and the evaluation recorder that measures it, are recorded in
[ADR 0010](./0010-checklist-sourcing-engine.md). The canary has still not been
executed.

A Role may own several strategies (PRO-326, [the threads plan](../plans/sourcing-chat-threads.md)).
This ADR describes one strategy per Role, but only its pointers were ever the decision; the
one-row-per-Role unique constraint was never an ADR. Each chat thread is now its own
`app.strategies` row with its own turns, versions, approvals and runs, up to ten open per Role.
Nothing above changes within a thread. Across threads, the Candidacy, the Ready pool, review
decisions, suppression, the Publish gate and the rule that a Role runs one search at a time stay
Role-wide.

See [Inngest and Integration Contracts](../INNGEST_AND_INTEGRATION_CONTRACTS.md),
[Database Architecture](../DATABASE_ARCHITECTURE.md), and
[the implementation plan](../plans/sourcing-chat.md).

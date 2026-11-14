# Sourcing chat

The chat agent answers a recruiter's message as one of four kinds. A proposal
carries a persona the Member approves and a checklist spec v2 behind it. The
flow around it is in [sourcing.md](sourcing.md). The adapter pattern is in
[ai-platform.md](ai-platform.md). The agent chat at `/chat` is a different system,
described in [agent-chat.md](agent-chat.md).

## Turn execution

- Function: `respond-sourcing-chat-v1` in
  `apps/workflows/src/inngest/respond-sourcing-chat.ts`. It runs
  `runSourcingChatTurn` inside one `step.run`. A busy lease throws
  `RetryAfterError`. `onFailure` dead-letters the turn.
- Claim: `runSourcingChatTurn` claims through `private.claim_sourcing_chat_turn_v2`
  (`packages/database/src/sourcing-chat-turn-repository.ts`). The claim adds the
  Role's job description text, the thread's current persona text and query plan,
  and whether the thread is locked. Each earlier turn it carries (the last ten
  that succeeded) also carries the turn's `text`, `company_list` and `fact_list`
  components when it showed any; nothing else of a stored turn's components
  leaves SQL, so no candidate card or proposal does.
- Branches: the claim reports the envelope version the turn's pinned prompt asks
  for (`private.sourcing_chat_prompt_envelope_version` reads the prompt's output
  schema). A message turn on version 6 takes the search-provider branch. A
  message turn on version 5, requested under the previous prompt and still pinned
  to it, and an analysis keep the earlier branches in
  `packages/application/src/sourcing-chat-turn.ts`, so a deploy needs no drain.
  `ai_runs.output_schema_version` records the same version.
- Adapter: `packages/integrations/src/sourcing-chat/openai-sourcing-chat.ts`.
  It uses the Responses API with `store: false` and a strict JSON schema. It
  sends each tool's description and quotes the input as untrusted data.
- Model, schema, template and reasoning effort come from the claimed
  `app.ai_prompt_versions` row, never from code.
- Round loop: a bounded number of tool rounds, then a forced final round with
  `tool_choice: "none"`. A function call in the forced round is
  `sourcing_chat_output_invalid`. An overall deadline sits inside the claim
  lease. The tool set carries its own per-turn call cap, which the loop reads.
  Limits are in `packages/integrations/src/sourcing-chat/openai-sourcing-chat.ts`.
- Exactly one repair round may resubmit the application's own findings. Each
  round replays the user item and prior reasoning with
  `include: ["reasoning.encrypted_content"]`, because the request is stateless.

## Envelope v6 and intents

The output is `sourcingChatTurnOutputSchemaV6` in
`packages/contracts/src/sourcing-chat-components.ts`: a kind, a reply, assumptions,
model components, questions and a proposal. The stored prompt schema is its JSON
Schema, which a drift test compares byte for byte.

| Kind          | Carries                                       | Stored                                                                        |
| ------------- | --------------------------------------------- | ----------------------------------------------------------------------------- |
| `answer`      | Text, company list, fact list, actions.       | No version.                                                                   |
| `clarify`     | One to three questions, two to four options.  | `questions_json` with `allowFreeText`; a `question_options` component.        |
| `proposal`    | Persona text, additions, a checklist spec v2. | One version with `prompt_text` and `query_plan_json`; a `proposal` component. |
| `acknowledge` | A short reply.                                | No version.                                                                   |

- The adapter reads only the fixed keys (`sourcingChatTurnOutputLenientSchemaV6`).
  `checkSourcingChatEnvelopeV6` in
  `packages/application/src/sourcing-chat-turn-v6.ts` judges the rest. It refuses
  a kind whose questions or proposal do not fit it (`envelope_kind_mismatch`), a
  question bundle the schema refuses, and a company list naming an id no lookup
  returned. A turn that is answering a bundle may not ask another, because the
  table keeps a turn either answering or asking.
- A proposal passes `checkSourcingProposalForSave` in
  `packages/application/src/sourcing-proposal-check.ts`: the payload schema,
  grounding, a re-parse after names are regrounded, no age or gender word in any
  query variant (`queryPlanMentionsProtectedAttribute`), the same screen over the
  spec (`sourcingChecklistV2ProtectedAttributeFindings`), and a projected cost
  no higher than the largest run cap. Age and gender the Member asked for are
  requirements with origin `member`, never query text. A requirement of any
  other origin may not use `estimated_age` or `inferred_gender` or a judgement
  text asking for an age or gender, and no preference may, because a preference
  carries no origin (`spec_protected_attribute`). A `member` requirement is left alone; the
  application cannot check that the Member really asked. A company the persona
  already names keeps the name it has there, and a lookup of the turn overrides
  it.
- The version's display texts come from `renderSourcingChecklistV2Text` in
  `packages/application/src/sourcing-workspace.ts`. The completion door
  `private.complete_sourcing_chat_turn` stores the intent, envelope version,
  components, `prompt_text`, the query plan copy and the dollar cost. The
  database refuses a plan that differs from the spec's own. A spec equal to the
  base version's is unchanged only when its persona text is too, so new text on
  an unchanged spec writes a version. A rejected envelope is stored on the failed
  run only when its `jsonb` text fits the failure door's 20,000 bytes.
- The request door accepts an answer as an option or, for a question that allows
  it, the Member's words (1 to 500 characters). The stored answer carries `text`
  and no option or label.
- Progress labels for the status poller are `reading_context`,
  `looking_up_companies`, `searching_web`, `drafting_proposal` and `answering`,
  beside the earlier ones. The constraint is on `app.sourcing_chat_turns`.

### Locked threads

A thread is locked when its current version is not a checklist spec v2 or its
newest search run came from the previous provider. The claim says so. A locked
thread is answered by code with an `acknowledge` turn and a `locked_notice`
component. No model, tool or provider call runs. This is the server's protection
of such a thread, whatever the composer allows.

## Analysis turns (retired)

An analysis turn assessed a thread's version and offered changes the Member
applied one at a time. New requests are refused before the database as
`sourcing_chat_turn_analysis_retired` (`requestSourcingChatTurn`). The prompt
capability `sourcing_strategy_analysis`, the claim branch and the stored turns
and suggestions remain readable until the previous provider's code is removed.

- Tables: `sourcing_chat_turns.analysis_json` and
  `app.sourcing_strategy_analysis_suggestions`.
- A stored analysis keeps its own envelope version (1), and the claim and
  completion doors keep that value for kind `analysis`.
- Applying a stored suggestion goes through `private.apply_sourcing_analysis_suggestion`,
  which writes an ordinary `human_edit` version through the same save door.

## Stopping a turn

A Member can stop a message turn that is pending or being answered. A stopped
turn is as if it was never sent: it applies no filters, leaves the conversation
and gives the Member's words back to the composer.

- Request: `stopSourcingMessageAction` in
  `apps/web/src/features/roles/sourcing-actions.ts` posts the Role, the thread
  and the turn. `stopSourcingChatTurn` in
  `packages/application/src/sourcing-chat-turn.ts` calls
  `private.stop_sourcing_chat_turn`, a web-only door that checks the active
  Member pair, an active Company, a Role that is not archived (`role_locked`),
  the thread and the turn.
- Effect: the door locks the job, the turn and the AI run in the order the
  completion doors use and sets all three to `cancelled`. It clears the job's
  claim token and lease, frees the thread's active-turn slot, returns the
  Member's own message (nothing for an analysis or for the answer to a question
  bundle, whose text the request door composed) and writes the
  audit event `sourcing.chat_turn_stopped` without it. A thread named only by this
  turn reads as unnamed again. A thread renamed by a Member or named by another
  message keeps its name.
- Outcomes: `stopped`, `already_stopped` (idempotent), `already_settled` (the turn
  succeeded, failed or was dead-lettered first) and the scope refusals. A
  completion racing a stop resolves to one terminal state, because both lock the
  job first. The request and archive doors lock the thread row first, so a stop
  racing one of them can deadlock; PostgreSQL aborts one side with `40P01` and
  the Member sees the retryable unavailable message.
- Worker: every worker door fences on the claim token, so after a stop the
  completion, failure, progress and lookup admission doors answer `stale` or
  `not_found`, the tool executor stops calling the provider, `complete_sourcing_chat_turn`
  appends no version and a retry cannot claim the job. `runSourcingChatTurn` ends
  `stale` without retrying. A provider call already in flight is not interrupted.
- Reads: `private.load_sourcing_workspace` leaves cancelled turns out of the
  window and of a thread's last activity. `private.request_sourcing_chat_turn`
  ignores them when it decides whether a question bundle is still the newest
  message, so the bundle is answerable again.
- The control is the Stop button that replaces Send in
  `apps/web/src/features/roles/components/sourcing/sourcing-chat.tsx` while a
  message turn is active.

## Tools

Contracts and caps: `packages/contracts/src/sourcing-chat-tools.ts`. Executor,
caps and grounding: `packages/application/src/sourcing-chat-tools.ts`. The
company lookup port is `packages/application/src/sourcing-company-lookup-port.ts`,
composed in `apps/workflows/src/app/api/inngest/route.ts` from
`apps/workflows/src/lib/exa-sourcing-search.ts`.

A search-provider turn offers `company_lookup` and hosted `web_search`, and only
when `EXA_API_KEY` is set. Without it the model is offered no tool.

| Tool             | Provider call                        | Per-turn cap                                   | Output and grounding                                                                                                                               |
| ---------------- | ------------------------------------ | ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `company_lookup` | Exa company search through the port. | Ten lookups, inside twelve calls, per attempt. | Returns id, name, headcount, funding, latest round, founding year and city. Ids with a usable name become the turn's grounded set. Cost is summed. |
| `web_search`     | OpenAI hosted tool, run server-side. | Two, inside the twelve calls.                  | Finds names only. Names must be grounded by a lookup. Sources are normalized by `normalizePublicSourceUrl` and stored in `web_sources_json`.       |

The previous provider's tools stay in the executor and are offered to no new
turn: `resolve`, `explore_values`, `preview_people`, `find_companies` and
`estimate_checklist`. They are deleted with the rest of that code.

## Admission, pacing and trust

- Every Exa lookup passes the shared gate `app.exa_rate_gate` through
  `private.admit_exa_request`, adapted by
  `packages/database/src/sourcing-chat-exa-admission.ts`. A gate that is a moment
  from open is waited for. A 429's Retry-After (five seconds when it names none) is recorded with
  `private.record_exa_rate_cooldown`. A call is never retried, because Exa has
  no idempotency key.
- The gate carries no claim fence. The executor writes one progress record
  before a round's lookups, and `private.record_sourcing_chat_turn_progress`
  fences on the claim token, so a stopped or taken-over turn dispatches no
  company lookup of that round and no later round. The round's lookups then run
  concurrently, three at a time, so the gate's spacing and the three admission
  attempts still hold; their results return in the model's call order. A stop
  that lands after the fence does not recall the rest of that round: the
  lookups in flight and those still queued dispatch, up to the ten-lookup cap,
  and the closing `drafting_proposal` write finds the stop. A lookup that
  throws stops the round from starting more. The hosted `web_search` runs
  inside the OpenAI call and is not fenced before it starts; a round that shows
  the claim gone ends the turn.
- A lookup counts against the ten-lookup cap in the synchronous step it starts
  in, before it awaits, so calls running side by side cannot pass the cap
  together. It gives the count back if the gate will not admit it, so only a
  call that reaches Exa spends a lookup and a later call of the same round may
  take its place; a call that starts with the cap full answers `cap_reached`.
- The caps (ten lookups, two web searches, twelve calls) belong to one attempt.
  A retried turn starts a fresh executor, so its attempts together may spend
  more; the Inngest retry count bounds that.
- Each lookup that reports a cost adds it to `cost_micro_usd` through
  `private.record_sourcing_chat_turn_spend`, keyed by job id and not fenced by
  the claim token, because Exa was paid whatever happened to the claim.
  Completion keeps the larger of the stored value and the attempt's own total, so
  it never lowers what the lookups added. A 429 with no Retry-After records a
  five-second cooldown.
- Tool results reach the model wrapped as `{"untrustedToolResult": ...}`. They
  never enter events, step results or logs. The job description, Brains, earlier
  turns and answers are quoted under `untrustedRequest`.
- The cards an earlier turn showed reach the model as `cardsShown`, plain text
  rendered by `packages/application/src/sourcing-chat-recent-cards.ts` from the
  validated component schema. Each turn is bounded at 1,500 characters and all
  ten together at 6,000 (1,000 and 3,000 under a prompt that names
  `jobDescriptionCut`, below), spent from the newest turn backwards; a cut carries a
  truncation marker and a turn with no room reads as an omission marker. A
  company's provider id is left out, so the agent still grounds each company it
  puts in a spec with a lookup of the turn. Only a turn pinned to a prompt whose template names `cardsShown` is sent
  it; an older pin gets the input it was written for.
- A turn pinned to a prompt whose template names `jobDescriptionCut` (v26) is
  sent a smaller input: its cards are bounded at 1,000 characters a turn and
  3,000 together, and once the thread holds a persona the job description is
  cut to its first 2,000 characters with a `[cut]` marker and
  `jobDescriptionCut: true`, before a persona exists it is sent whole (bounded
  at 20,000), and each earlier turn's reply is cut at 1,200 characters. Every
  tool round replays the whole input, so the cut is what keeps a long job
  description from being paid for in each round. An older pin gets the input it
  was written for.
- The previous provider's calls pass `admit_sourcing_chat_lookup` and the gate
  `app.crust_token_rate_gate`. Credits are recorded as `credits_used_milli`.

## Grounding

- Every company id in a spec v2 requirement or preference, and in a company list,
  must come from the base spec or from this turn's lookups
  (`everySourcingSpecV2CompanyIdKnown` in
  `packages/application/src/sourcing-chat-tools.ts`). Ids are strings. Otherwise
  the turn fails with `proposal_company_ungrounded` or
  `component_company_ungrounded`.
- Grounded ids have their display names overwritten with the lookup's canonical
  name (`withGroundedSourcingSpecV2Names`). A re-parse failure is
  `proposal_regrounded_invalid`.
- The previous provider's numeric ids follow the same rule through
  `everySourcingSpecCompanyIdKnown`, and `deriveSafeNarrowing` recomputes its
  derived filters. See [sourcing.md](sourcing.md).

## Run status system turns

An Exa run writes its lifecycle into the thread as system turns: rows of
`app.sourcing_chat_turns` with `turn_intent = 'system'`, a single `run_status`
component, `system_run_id` and a digest of the entry. The unique index on
`(system_run_id, system_entry_digest)` records a repeated transition once. The
worker writes `searching`, `reading_profiles` (with the scanned count), `done`
for a run with no judgement and `failed` through `record_sourcing_system_turn`,
fenced by the scan job's claim token. `judging` is written in SQL by
`private.begin_sourcing_run_evaluation_unchecked` through
`private.write_sourcing_system_turn`, because an evaluation job holds no
job-level claim token. A turn carries counts and states only, never candidate
data. A stopped run and a judged `done` write no turn yet, so the web derives them:
`sourcing-view-model.ts` merges a run's turns onto the last one and reads the
outcome from the thread's newest run. A run that is neither active nor the newest
and wrote no terminal entry reads as stopped when its first entry came after the
newest run was requested, and as ended when it came before.

A LinkedIn import writes no system turn: the door accepts only a scan or
evaluation job of a search source. Its entry and cards are drawn from the Role's
import read instead, and its cards hang on no turn (see
[sourcing-runs.md](sourcing-runs.md)).

The turn stores no candidate cards. The web attaches a `candidate_cards`
component (`runId` and `strategyVersionId`) to the newest status turn that names
the chat's newest finished run, and draws it from the run's own results (see
[sourcing.md](sourcing.md)). An earlier completed run that still has undecided
candidates gets a collapsed group on its own status turn. A decision on a card
records that turn's id in its decision context.

## Tables

| Table                                        | Role                                                                                                                                                                        |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app.sourcing_chat_turns`                    | Kind, intent, envelope version, components, message, status (including `cancelled`), base and result versions, questions, answers, sources, credits, dollar cost, analysis. |
| `app.sourcing_strategy_analysis_suggestions` | One suggestion of a stored analysis: kind, change, grounded companies, status, applied version.                                                                             |
| `app.strategies`                             | Thread. One active turn per thread.                                                                                                                                         |
| `app.strategy_versions`                      | Immutable specs written by completed turns, with `prompt_text` and `query_plan_json` for a proposal.                                                                        |
| `app.ai_runs`, `app.ai_run_sources`          | Prompt pin, token counts, envelope version, source versions.                                                                                                                |
| `app.exa_rate_gate`                          | Singleton pacing gate for Exa.                                                                                                                                              |
| `app.crust_token_rate_gate`                  | Singleton pacing gate for the previous provider.                                                                                                                            |

A turn stuck past its lease is dead-lettered lazily by the next request.
Question-bundle answers are rebuilt in SQL from stored options by
`private.request_sourcing_chat_turn`. A stale bundle is `question_turn_stale`.

## Known gaps

- A failed sourcing chat turn is recorded with an unknown OpenAI cost, because
  its failure door takes no usage. See [ai-platform.md](ai-platform.md).
- `checkSourcingProposalForSave` in `packages/application/src/sourcing-proposal-check.ts`
  refuses a query plan only when its projected cost exceeds the cap it is given,
  `sourcingRunMaximumCostCapMicroUsd` unless the caller holds a tighter one.
  `sourcingProposalRunSettings` in `packages/application/src/sourcing-proposal-approval.ts`
  starts every run at `sourcingRunDefaultCostCapMicroUsd`. The query plan schema's largest plan
  projects less than the default cap, so no accepted plan exceeds it. A higher
  variant or result limit would let a plan through that the scan stops early
  with `credit_cap`.

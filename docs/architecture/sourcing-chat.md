# Sourcing chat

The chat agent turns a recruiter message into a validated checklist spec. The
flow around it is in [sourcing.md](sourcing.md). The adapter pattern is in
[ai-platform.md](ai-platform.md).

## Turn execution

- Function: `respond-sourcing-chat-v1` in
  `apps/workflows/src/inngest/respond-sourcing-chat.ts`. It runs
  `runSourcingChatTurn` inside one `step.run`. A busy lease throws
  `RetryAfterError`. `onFailure` dead-letters the turn.
- Adapter: `packages/integrations/src/sourcing-chat/openai-sourcing-chat.ts`.
  It uses the Responses API with `store: false` and a strict JSON schema.
- Output: `{reply, assumptions, spec | null, questions | null}`. The schema is
  `sourcingChatTurnOutputSchema` in
  `packages/contracts/src/sourcing-search-spec.ts` plus the checklist contract.
- Judgement ranking preferences carry `signal: null` and their criterion in
  `text`. The provider schema permits null and the runtime requires it.
- Model, schema, template and reasoning effort come from the claimed
  `app.ai_prompt_versions` row, never from code.
- Round loop: a bounded number of tool rounds, then a forced final round with
  `tool_choice: "none"`. A function call in the forced round is
  `sourcing_chat_output_invalid`. An overall deadline sits inside the claim
  lease, and a shorter deadline applies with no tools. Limits are in
  `packages/integrations/src/sourcing-chat/openai-sourcing-chat.ts`.
- Exactly one repair round may resubmit schema issues. The tool-free request is
  byte-identical to the request before tools existed.
- Each round replays the user item and prior reasoning with
  `include: ["reasoning.encrypted_content"]`, because the request is stateless.

## Analysis turns

An analysis is a turn of kind `analysis`. It assesses the thread's current
version before the Member approves it and answers with changes the Member may
apply one at a time. It occupies the thread's one active-turn slot, uses the
same job, claim, lease and estimate machinery as a message, and is never part of
the chat transcript.

- Request: `analyzeSourcingStrategyAction` in
  `apps/web/src/features/roles/sourcing-actions.ts` calls
  `private.request_sourcing_chat_turn` with kind `analysis`. The browser sends
  the thread and an idempotency key. The door stores a fixed server sentence in
  `member_message`, pins the current version as `base_version_id` and refuses a
  thread with no version or whose current version is not a checklist, because a
  strategy from before checklists cannot take a suggestion.
- Prompt: the claim pins capability `sourcing_strategy_analysis` and envelope
  schema version 1. A message turn keeps `sourcing_chat_turn` and its own
  envelope version. The claim returns `turn_kind` and the stored estimate of the
  base version (`base_estimate_json`). Earlier turns sent to the model are
  messages only.
- Tools: `resolve`, `explore_values` and `estimate_checklist`. `preview_people`,
  `find_companies` and hosted `web_search` are refused or not offered
  (`packages/application/src/sourcing-chat-tools.ts`). `estimate_checklist`
  tests only the stored base spec, ignoring `notes`, and refuses any other spec
  as `not_current_strategy`.
- Output: a verdict, a summary and suggestions. Each suggestion is a change to
  the spec, not a replacement spec. Its kind is one of `add_requirement`,
  `remove_requirement`, `change_pool_filter`, `add_preference` and
  `remove_preference`. The change object has ten flat nullable members and a
  per-kind check says which must be set
  (`packages/contracts/src/sourcing-strategy-analysis.ts`). The strict JSON
  schema reuses the checklist spec definitions.
- Validation: the adapter parses a lenient envelope, so only an invalid envelope
  fails the analysis. Each suggestion is judged on its own, because the model
  sends a requirement with null sibling keys and may name a company by id alone.
  `checkSourcingAnalysisSuggestions` in
  `packages/application/src/sourcing-strategy-analysis.ts` normalizes each
  change, applies the per-kind member rules and the bounds, fills grounded
  company names, patches the change onto the analyzed spec and runs
  `checkSourcingSpecForSave` in `packages/application/src/sourcing-spec-check.ts`.
  That check is the schema parse, grounding, regrounding, `deriveSafeNarrowing`
  and `compileSourcingSearch` that a message turn's spec also passes. One repair
  round names each failing suggestion and why. Those still failing are dropped
  and counted in `facts.droppedSuggestionCount`.
- Facts: the pool size, the sample size and pass count, the requirement count and
  whether a sample exists come from the stored estimate and the spec
  (`buildSourcingAnalysisFacts`). The model does not write them.
- Completion: `private.complete_sourcing_chat_turn` takes the analysis payload,
  re-checks its shape with `private.sourcing_analysis_payload_is_valid`, stores
  the verdict, summary and facts in `sourcing_chat_turns.analysis_json` and
  inserts one `sourcing_strategy_analysis_suggestions` row per suggestion. It
  never appends a version and never changes `current_version_id`,
  `latest_approved_version_id` or `lock_version`. The check
  `sourcing_chat_turns_analysis_check` keeps answers, questions, preview and a
  result version null. The stored reply is the summary.
- The one estimate an analysis may keep is the base spec's. The predicate that
  marks the base as estimated for a message turn counts it, so a later turn does
  not buy the sample again.

### Applying a suggestion

A suggestion is `pending`, `dismissed` or `applied`. Dismiss and Undo move
between the first two with `private.set_sourcing_analysis_suggestion_status`.
Apply is `private.apply_sourcing_analysis_suggestion`.

- `applySourcingAnalysisSuggestion` reloads the workspace, patches the change
  onto the version that is current now and runs the same save check. If the
  current version no longer has what the change assumes, or the patched spec
  fails the check, it returns `suggestion_stale` and writes nothing. A second
  suggestion therefore applies onto the version the first one saved.
- The door locks the suggestion row and calls `save_sourcing_strategy_edit` in the
  same transaction. The result is an ordinary `human_edit` version with change
  reason "Applied analysis suggestion <n>: <title>". Added requirements and
  preferences have origin `member`. Its idempotency key is the suggestion id, so
  a retry returns the version it already saved.
- A saved version withdraws an approval by the usual pointer arithmetic;
  `latest_approved_version_id` is left alone.
- An analysis is current when its base version is the current version or the
  current version is one of its own applied versions. The Sourcing tab reopens a
  current analysis instead of asking again. An older one is replaced by a new
  analysis.
- `private.load_sourcing_workspace` returns the twenty newest message turns of a
  thread and, whatever its age, the thread's newest analysis, so an analysis never
  pushes a message out of the visible history and the footer and dialog never
  depend on the window.
- Apply, Dismiss and Undo all refuse a Role whose Brain is not approved.
- The web surface is `apps/web/src/features/roles/components/sourcing/sourcing-analysis-dialog.tsx`.
  The chat composer reads "Analysis running" while an analysis is active and the
  transcript shows only message turns.
- A failed analysis offers Try again in the dialog and no Resend.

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
  `not_found`, the tool executor stops calling Crust, `complete_sourcing_chat_turn`
  appends no version and a retry cannot claim the job. `runSourcingChatTurn` ends
  `stale` without retrying. A provider call already in flight is not interrupted.
- Reads: `private.load_sourcing_workspace` leaves cancelled turns out of the
  window and of a thread's last activity. `private.request_sourcing_chat_turn`
  ignores them when it decides whether a question bundle is still the newest
  message, so the bundle is answerable again.
- Analysis turns accept the same door. The Sourcing tab offers no control for
  them.
- The control is the Stop button that replaces Send in
  `apps/web/src/features/roles/components/sourcing/sourcing-chat.tsx` while a
  message turn is active.

## Tools

Contracts and caps: `packages/contracts/src/sourcing-chat-tools.ts`. Executor,
caps and grounding: `packages/application/src/sourcing-chat-tools.ts`. Port
implementations: `apps/workflows/src/lib/sourcing-chat-*.ts`, wired in
`apps/workflows/src/app/api/inngest/route.ts`. Each tool exists only when
`CRUSTDATA_API_KEY` is set.

| Tool                 | Provider call                                                                                                                  | Per-turn cap                                                          | Output and grounding                                                                                                                                                                 |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `resolve`            | Crust company identify or person and company autocomplete. Kinds: company, school, title, location, skill, industry, investor. | Shared call and query caps.                                           | Returned company ids become the turn's grounded set.                                                                                                                                 |
| `preview_people`     | Paid Crust person search (`apps/workflows/src/lib/sourcing-chat-preview.ts`)                                                   | Small fixed cap.                                                      | The model sees identity-stripped profiles. Named samples are stored for the Member only in `preview_json`.                                                                           |
| `explore_values`     | Crust person autocomplete over allow-listed fields (`sourcingExplorableFieldKeys`)                                             | In the shared cap.                                                    | Frequent values. Other fields return `unsupported_field` without a call.                                                                                                             |
| `find_companies`     | Paid Crust company search (`apps/workflows/src/lib/sourcing-chat-find-companies.ts`)                                           | One.                                                                  | Rows ground company ids. Fields from `packages/contracts/src/sourcing-company-field-catalog.ts`.                                                                                     |
| `web_search`         | OpenAI hosted tool, run server-side                                                                                            | Small fixed cap, bounded sources.                                     | Finds names only. Names must be confirmed by `resolve`. Sources are normalized by `normalizePublicSourceUrl` and stored in `web_sources_json`. Offered only when `resolve` exists.   |
| `estimate_checklist` | Paid Crust person search over a fixed sample plus company facts snapshots                                                      | One, checklist only, refused for an unchanged estimated base version. | Runs the real evaluator on the sample. Stores rates and a projected scan cost in `estimate_json`. Counts only, no profiles. Offered only when preview and company facts ports exist. |

Cap values live in `packages/contracts/src/sourcing-chat-tools.ts`.

## Admission, pacing and trust

- Every Crust call passes `admit_sourcing_chat_lookup`. The door checks the exact
  claim token and a live lease, then takes the account-wide pacing gate
  `app.crust_token_rate_gate`. Scans and company facts share the gate.
- Tool results reach the model wrapped as `{"untrustedToolResult": ...}`. They
  never enter events, step results or logs.
- `preview_people` samples strip name, LinkedIn URL, photo and provider id
  (`toModelPreviewSample` in `packages/application/src/sourcing-profile-projection.ts`).
- Credits spent per turn are recorded as `credits_used_milli` on
  `app.sourcing_chat_turns`.

## Grounding

- Every `companyIds` entry in filters, ranking or employer predicates must come
  from the base spec or from this turn's tool results
  (`everySourcingSpecCompanyIdKnown` in
  `packages/application/src/sourcing-chat-tools.ts`). Otherwise the turn fails
  with `spec_company_ungrounded`.
- Grounded ids have their display names overwritten with the provider's canonical
  name (`withGroundedSourcingSpecNames`). A re-parse failure is
  `spec_regrounded_invalid`.
- `deriveSafeNarrowing` recomputes derived filters in code. See
  [sourcing.md](sourcing.md).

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
data. A stopped run and a judged `done` write no turn yet.

## Tables

| Table                                        | Role                                                                                                                    |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `app.sourcing_chat_turns`                    | Kind, message, status (including `cancelled`), base and result versions, preview, estimate, sources, credits, analysis. |
| `app.sourcing_strategy_analysis_suggestions` | One suggestion of an analysis: kind, change, grounded companies, status, applied version.                               |
| `app.strategies`                             | Thread. One active turn per thread.                                                                                     |
| `app.strategy_versions`                      | Immutable specs written by completed turns.                                                                             |
| `app.ai_runs`, `app.ai_run_sources`          | Prompt pin, token counts, source versions.                                                                              |
| `app.crust_token_rate_gate`                  | Singleton pacing gate.                                                                                                  |

A turn stuck past its lease is dead-lettered lazily by the next request.
Question-bundle answers are rebuilt in SQL from stored options by the door
introduced in `supabase/migrations/20260928000000_sourcing_chat_questions_estimate.sql`.

## Known gaps

- The sourcing chat adapters write `costMinor: 0`. No code in the repository
  prices OpenAI usage into `ai_runs.cost_minor`. See [ai-platform.md](ai-platform.md).

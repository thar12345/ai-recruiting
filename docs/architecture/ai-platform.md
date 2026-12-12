# AI platform

Every live model call goes to OpenAI through the Responses API from
`apps/workflows`, except the agent chat turn, which `apps/web` runs. The web app
makes no other model call. `OPENAI_API_KEY` is in both runtimes' names in
`packages/config/src/internal/runtime-env.ts`.

## Capability inventory

Capability is the value of `app.ai_prompt_versions.capability`. The active row
for a capability supplies the template, model, output schema and reasoning
effort. See each adapter for its limits.

| Capability                             | Adapter (`packages/integrations/src/`)                | Use case (`packages/application/src/`)                                                                                        | Output contract (`packages/contracts/src/`)            | Function (event)                                                                                                               | Gate                                                   |
| -------------------------------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------ |
| `agent_chat_turn`                      | `agent-chat/ai-sdk-agent-model.ts`                    | `runAgentTurn` in `agent-turn-runner.ts`                                                                                      | `agent-chat-turn.ts`                                   | `POST /api/chat/turns` (no event)                                                                                              | Key, active prompt row, chat pilot. Seeded inactive.   |
| `candidate_compensation_estimation`    | `compensation/openai-compensation.ts`                 | `runCompensationEstimate` in `compensation-estimation.ts`                                                                     | `compensation-model.ts`, `compensation.ts`             | `estimate-candidate-compensation-v1` (`candidate-compensation.estimate.requested.v1`)                                          | Key and an active prompt row.                          |
| `sourcing_chat_turn`                   | `sourcing-chat/openai-sourcing-chat.ts`               | `runSourcingChatTurn` in `sourcing-chat-turn.ts`                                                                              | `sourcing-chat-components.ts`, `sourcing-checklist.ts` | `respond-sourcing-chat-v1` (`sourcing-chat.turn.requested.v1`)                                                                 | Key. Tools also need `EXA_API_KEY`.                    |
| `sourcing_strategy_analysis`           | `sourcing-chat/openai-sourcing-chat.ts`               | `runSourcingChatTurn` in `sourcing-chat-turn.ts`                                                                              | `sourcing-strategy-analysis.ts`                        | `respond-sourcing-chat-v1` (`sourcing-chat.turn.requested.v1`)                                                                 | Retired: no new request. Key.                          |
| `sourcing_profile_judgement`           | `sourcing-judgement/openai-sourcing-profile-judge.ts` | `runSourcingJudgementBatch` in `sourcing-run-evaluation.ts`                                                                   | `sourcing-profile-judgement.ts`                        | `evaluate-sourcing-run-v1` (`sourcing-run.evaluation.requested.v1`)                                                            | Key.                                                   |
| `role_brain_generation`                | `role-brain/openai-role-brain.ts`                     | `runRoleBrainGeneration` in `role-brain-generation.ts`                                                                        | `role-brain-generation.ts`                             | `generate-role-brain-v1` (`role-brain.generate.requested.v1`)                                                                  | Key.                                                   |
| `role_brain_weekly_diff`               | `role-brain/openai-role-brain-diff.ts`                | `runRoleBrainDiff` in `role-brain-diff.ts`                                                                                    | `role-brain-diff.ts`                                   | `generate-role-brain-diff-v1` (`role-brain.diff.requested.v1`)                                                                 | Key.                                                   |
| `company_brain_generation`             | `company-brain/openai-company-brain.ts`               | `runCompanyBrainGeneration` in `company-brain-generation.ts`                                                                  | `company-brain-research.ts`                            | `generate-company-brain-v1` (`company-brain.generate.requested.v1`)                                                            | Key.                                                   |
| `context_item_extraction`              | `context-brain/openai-context-extraction.ts`          | `runContextExtractionWindow` in `context-item-extraction.ts`                                                                  | `context-item-extraction.ts`                           | `extract-context-item-v1` (`context-item.extraction.requested.v1`)                                                             | Key and `MCP_CONNECT_ENABLED`.                         |
| `company_context_brain_composition`    | `context-brain/openai-context-composition.ts`         | `composeContextBrain` in `context-brain-build.ts`                                                                             | `context-brain-composition.ts`                         | `build-context-brain-v1` (`context-brain.build.requested.v1`, `context-item.removed.v1`, `context-brain.compose.requested.v1`) | Key and `MCP_CONNECT_ENABLED`.                         |
| `role_context_brain_composition`       | `context-brain/openai-context-composition.ts`         | `composeContextBrain` in `context-brain-build.ts`                                                                             | `role-context-brain-composition.ts`                    | `build-context-brain-v1` (a Role event of the same three triggers)                                                             | Key and `MCP_CONNECT_ENABLED`.                         |
| `campaign_copy_generation`             | `campaign-copy/openai-campaign-copy.ts`               | `runCampaignCopyDraft` in `campaign-copy-draft.ts`                                                                            | `campaign-copy-draft.ts`                               | `draft-campaign-copy-v1` (`campaign-copy.draft.requested.v1`)                                                                  | Key.                                                   |
| `reply_classification`                 | `triage/openai-reply-classifier.ts`                   | `runReplyClassification` in `triage/classification.ts`                                                                        | `triage-classification.ts`                             | `classify-reply-v1` (`triage-classification.run.requested.v1`)                                                                 | `TRIAGE_CLASSIFIER_ENABLED=1` and key.                 |
| `autonomous_sourcing_persona`          | `autonomous-sourcing/openai-persona-agent.ts`         | `runAutonomousSourcingPersonaStep` in `autonomous-sourcing-persona.ts`                                                        | `autonomous-sourcing-persona.ts`                       | `run-autonomous-sourcing-cycle-v1` (`autonomous-sourcing-cycle.requested.v1`)                                                  | Key and an active row. Activated by migration.         |
| `autonomous_sourcing_judgement`        | `autonomous-sourcing/openai-profile-judge.ts`         | `runAutonomousSourcingJudgementStep` in `autonomous-sourcing-judgement.ts`                                                    | `autonomous-sourcing-judgement.ts`                     | `run-autonomous-sourcing-cycle-v1` (`autonomous-sourcing-cycle.requested.v1`)                                                  | Key and an active row. Activated by migration.         |
| `autonomous_sourcing_target_companies` | `autonomous-sourcing/openai-target-company-agent.ts`  | `buildAutonomousTargetCompanyRequest` and `resolveAutonomousTargetCompanyAnswer` in `autonomous-sourcing-target-companies.ts` | `autonomous-sourcing-target-companies.ts`              | `build-autonomous-sourcing-target-list-v1` (`autonomous-sourcing-target-list.build.requested.v1`)                              | Key and an active row. Activated by migration.         |
| `autonomous_sourcing_learning`         | `autonomous-sourcing/openai-learning-agent.ts`        | `runAutonomousSourcingLearningAttemptStep` in `autonomous-sourcing-learning-run.ts`                                           | `autonomous-sourcing-learning-agent.ts`                | `update-autonomous-sourcing-learnings-v1` (`autonomous-sourcing-learnings.update.requested.v1`)                                | Key and an active row. Activated by migration.         |
| `autonomous_sourcing_role_personas`    | `autonomous-sourcing/openai-role-persona-writer.ts`   | `runAutonomousSourcingPersonaWritingAttemptStep` in `autonomous-sourcing/persona-writer.ts`                                   | `autonomous-sourcing-role-persona-writer.ts`           | `write-autonomous-sourcing-personas-v1` (`autonomous-sourcing-role-personas.write.requested.v1`)                               | Key, the worker gate and an active row.                |
| `autonomous_sourcing_fit_judge`        | `autonomous-sourcing/openai-fit-judge.ts`             | `runAutonomousSourcingFitJudgeStep` in `autonomous-sourcing/fit-judge.ts`                                                     | `autonomous-sourcing-fit-judge.ts`                     | `run-autonomous-sourcing-persona-cycle-v1` (`autonomous-sourcing-persona-cycle.requested.v1`)                                  | Key, the worker gate and an active row.                |
| `autonomous_sourcing_move_read`        | `autonomous-sourcing/openai-move-reader.ts`           | `runAutonomousSourcingMoveReadStep` in `autonomous-sourcing/move-read.ts`                                                     | `autonomous-sourcing-move-read.ts`                     | `run-autonomous-sourcing-persona-cycle-v1` (`autonomous-sourcing-persona-cycle.requested.v1`)                                  | The switch, the key and an active row.                 |
| `market_news_research`                 | `market-news/openai-market-news.ts`                   | `runMarketNewsResearchStep` in `market-news-research.ts`                                                                      | `market-news-research.ts`                              | `research-market-news-v1` (`market-news.research.requested.v1`)                                                                | Key and an active row. Activated by migration.         |
| `triage_submission_note`               | `triage/openai-message-drafter.ts`                    | `runMessageDraft` in `triage/drafting.ts`                                                                                     | `triage-message-draft.ts`                              | `generate-message-draft-v1` (`message-draft.generate.requested.v1`)                                                            | Same as classifier.                                    |
| `triage_reply_draft`                   | `triage/openai-message-drafter.ts`                    | `runMessageDraft`                                                                                                             | `triage-message-draft.ts`                              | `generate-message-draft-v1`                                                                                                    | Same as classifier. Prompt row can be seeded inactive. |

The agent chat turn is the only capability that streams to a person and the only
one the web app runs. Its runner, limits, replay window, tools, approvals and
audit trail are in [agent-chat.md](agent-chat.md). The adapter is the one file
`apps/web/src/server/agent-chat-model.ts` reaches.

Company Brain returns source-cited items across product, customers and business
model, competitors, technology and engineering, funding, growth, founders,
and selling points. The prompt leaves the retired talent slot unknown; the
wire contract keeps that slot for saved-version compatibility. Its contract also
accepts historical five-section research for pinned older jobs. It has one research call and no
separate composition, review or publication capability.

Not AI:

- `packages/integrations/src/jd-extraction/` fetches job description pages and
  makes no model call.
- Scan and rescore functions are deterministic. Their AI step is the judgement
  batch.
- `evaluateSourcingChecklist` and `sourcing-signal-scorer.ts` are code.

## Prompt versioning

Table `app.ai_prompt_versions`: `capability`, `version_number`, `provider`,
`model_default`, `prompt_template`, `output_schema_json`, `schema_hash`,
`reasoning_effort` (`minimal`, `low`, `medium`, `high` or null), `created_at`,
`activated_at`, `retired_at`. There is no stored template hash column. Migrations
and scripts compute the SHA-256 of `prompt_template`.

- `unique (capability, version_number)`.
- One active row per capability: partial unique index
  `ai_prompt_versions_one_active_idx` where activated and not retired.
- `unique (id, provider)` backs a composite foreign key from `app.ai_runs`.
- The trigger `private.protect_ai_prompt_version` forbids delete, makes content
  columns immutable and makes the lifecycle one-way: activate once, retire once,
  never retire an inactive row.
- A new version is a migration with one `do $prompt_vN$` block. It locks the
  previous row, verifies its identity and state, then retires it and inserts the
  new row as active in one transaction. If the new version already exists it
  requires byte equality of provider, model, effort, schema and hashes.
  Procedure and template are in the `shipping-a-prompt-version` skill.
- Company Brain activation can select an already seeded prompt. The migration
  locks both lifecycle rows and verifies the reviewed provider, model, effort,
  schema and template hashes before retiring the active row and activating the
  seed atomically. It refuses while any Company Brain AI run is processing and
  preserves the compatible runtime floor.
- A request door selects the single active row and copies its id into
  `app.ai_runs.prompt_version_id` and the input manifest. It returns
  `prompt_unavailable` when none is active. The claim hands the adapter that
  row's template, schema, model and effort, so a later activation does not affect
  in-flight work. `ai_runs.prompt_version_id` is not null with a foreign key.
- The sourcing chat envelope also carries its own `schemaVersion`, rejected on
  mismatch by `packages/database/src/sourcing-chat-turn-repository.ts`. A message
  turn is read in envelope 6 and an analysis turn in envelope 1, and the
  repository pairs them by turn kind. Envelope 6 adds the turn kind and a
  checklist spec v2 proposal.
- Local activation of reviewed seeded rows is `scripts/local/ai-prompts.ts`. It
  pins capability, id, model, provider and both hashes and refuses unless the
  schema revision equals `MAX_SCHEMA_REVISION`. The lifecycle proof is
  `scripts/local/verify-ai-prompt-lifecycle.ts`.
- Drift guards: `scripts/database/sourcing-chat-prompt-schema-drift.test.ts` parses
  the newest sourcing chat prompt migration and asserts that the embedded schema
  equals the contracts JSON schema and semantically admits judgement preferences
  with a null signal. `scripts/database/sourcing-strategy-analysis-prompt-schema-drift.test.ts`
  does the same for the analysis prompt, whose definitions must be the checklist
  spec's own. Other capabilities rely on hand-written JSON
  schemas beside zod and contract tests in `packages/contracts/test/`.

## Adapter pattern

All adapters start with `import "server-only"` and share a shape.

- A `create...FromSender(sender)` factory over a narrow `responses.create`
  sender, so tests need no HTTP. A `create...(apiKey)` factory wraps
  `new OpenAI({apiKey, maxRetries: 0, timeout})`.
- Request body: `store: false`, `stream: false`, `instructions` from the stored
  template and `model` from the stored row. Output normally uses strict
  `json_schema`. Company Brain can select native text through its immutable
  schema metadata, then parse it into the same internal research contract.
- Untrusted text is wrapped as JSON under one named key such as
  `untrustedRequest`, `untrustedTranscriptLines` or `untrusted_company_identity`.
  The stored prompt tells the model these are quoted data.
- Per call: `maxRetries: 0` and an `AbortSignal` timeout. Inngest step retries
  and database leases own retries.
- Sourcing chat, judgement and Company Brain read `reasoning_effort`. Company
  Brain requires `high` for the nine-section contract. The target company agent
  reads it too, as does the market news research: null is `medium`, and `minimal`
  or an unknown value is `configuration_unavailable` with no call, because hosted
  web search does not run at minimal effort. Other adapters hardcode `low`, so a stored effort there has no
  effect.
- Company Brain, the target company agent and the market news research require
  hosted web search: `tools: [{type: "web_search"}]` with `tool_choice: "required"`,
  a `max_tool_calls` cap (8 for the target company agent, 4 for the market news
  research) and a streamed call that waits for one final response. `tool_choice`
  does not prove a search finished, so the target company agent also requires one
  completed `web_search_call` whose action is a search and otherwise ends as
  `target_company_search_missing`, and the market news research ends as
  `market_news_search_missing`. Every `web_search_call` item in a response is
  counted and priced, finished or not.
- Outcomes: a refusal is `provider_refused` (not retryable). `response.error`
  goes through `classifyOpenAIResponseError`. An incomplete response is
  `provider_unavailable` (retryable), except for Company Brain and the target
  company agent, whose cut-off response is `provider_incomplete` (not retryable).
  Unparsable output is `<capability>_output_invalid`. A non-object stored schema is
  `configuration_unavailable`. The market news research also ends as
  `market_news_sources_invalid` when it cannot read the search results.
- Adapters return raw parsed JSON plus token counts. The application use case
  validates with the zod contract.
- Failure classification is `packages/integrations/src/openai-provider-failure.ts`.
  It maps by status and allowlisted nested codes only, never messages: auth,
  permission, timeout, unavailable, `provider_credits_exhausted` (not retryable),
  `provider_rate_limited` (retryable). `classifyOpenAIUnavailableCause` separates
  a connection never established from a connection lost.
- Fail closed: each adapter exports an `unavailable...` port returning
  `configuration_unavailable`, not retryable, so a job settles failed with a named
  state. `apps/workflows/src/app/api/inngest/route.ts` selects it when
  `config.openAiApiKey` is undefined.

## Tool use

- The agent chat turn and the sourcing chat use function tools. The agent offers
  no hosted tool, and its catalogue is in [agent-chat.md](agent-chat.md#tools).
  Sourcing chat's only function tool is `company_lookup`, beside hosted
  `web_search`. See [sourcing-chat.md](sourcing-chat.md). The executor owns
  schema validation, caps, pacing admission, the grounded company set and the
  dollar cost. The adapter sends each tool's description.
- Company Brain requires hosted `web_search` with a call cap. For nine-section
  strict JSON, source authority includes completed search/open/find action URLs and
  validated native `url_citation` annotations on completed output messages.
  Annotations require a completed hosted search and valid text coordinates.
  Model-authored JSON URLs alone cannot extend the provider-recorded source set.
  Historical research retains its search-source contract. The research response
  allows sixteen hosted actions, bounded output and an eight-minute timeout.
  Its longer job lease accommodates that response. Only cited sources are saved.
  Membership records provider citation authority; it proves neither that a page
  was opened nor that its claims are true.
- Company Brain schema metadata `x-provena-wire-format` selects
  `native-cited-sections-v1` for native text output. Missing metadata preserves
  strict JSON; unsupported metadata fails closed. Native parsing requires a
  completed web search or safe page action, all nine named section headings and
  cited bullets or unknown sections. It binds provider citation offsets to the containing bullet and
  removes only validated citation markers. Citation URLs are normalized before
  duplicate sources coalesce. Uncited or ambiguously bound prose
  fails rather than borrowing another paragraph's sources. The internal
  nine-section JSON contract, grounding and saved consumer inputs remain the same.
  Parsing is in
  `packages/integrations/src/company-brain/native-company-brain-research.ts`.
- The market news research requires hosted `web_search` for at most four calls and
  asks for the sources of each search (`include: ["web_search_call.action.sources"]`).
  Its source authority is the union of the sources of completed `search` actions.
  The pages a model opened or searched within and the calls that did not complete add
  nothing, and a model-authored address never extends the set. The reader is
  `packages/integrations/src/openai-web-search-sources.ts`, which Company Brain also
  uses. The adapter returns those addresses and no page text. A response with more
  than four searches, an output item it does not know or a search with no readable
  sources is `market_news_sources_invalid`.
- `groundMarketNewsEvents` in `packages/domain/src/market-signals/news-grounding.ts`
  reads the research answer event by event. An event is kept only when its kind and
  detail are a pair of the table, its address is a page the search returned (or
  differs from one only by tracking parameters, which the returned form replaces), its
  day is a real day inside the window and not faded under the signal rules, its company
  name holds no personal data shape, its company is identified and it repeats no event
  already kept. Otherwise it is dropped and counted under one closed reason, and the
  other events of the answer stand. The model never sets a strength: the closed detail maps to it in code.
  An untracked company is a candidate for an Exa lookup only for a strong event, and a
  tracked company's name is never taken from the model.
- Every other capability is tool-free.

## Cost and usage accounting

`app.ai_runs` has one row per attempt: capability, prompt version, provider,
model, status, a unique idempotency key per capability, an ids-only
`input_manifest_json`, `output_json`, error code, token counts (total enforced as
the sum), `cost_minor`, `cost_micro_usd`, `currency`, `job_run_id`,
`provider_response_id`, `tool_call_count`, `usage_measurement_status` and
`cost_calculation_status`. `app.ai_run_sources` records each input source id
and content checksum.

Adapters report the usage a call returned and never a price. Tokens, cached and
reasoning tokens and each `web_search_call` item come from the response
(`readResponsesUsage` in `packages/integrations/src/openai-usage.ts`), summed
across the rounds of one run. A response with no usable usage reports none, and
so does a sourcing chat answer whose one repair round threw, because that round
may have been billed before it failed.
The agent chat adapter maps each AI SDK step's usage the same way
(`packages/integrations/src/agent-chat/ai-sdk-agent-model.ts`), and a step that
reports no input or output count reports none rather than zero.

The command that settles the run prices that usage with `priceOpenAiRun`
(`packages/application/src/ai-run-cost.ts`) from the one dated price table in
`packages/domain/src/ai-model-prices.ts`: nano-USD per token, selected by the
day of the call, with a long-context tier, a rate per web search call and cached
tokens charged at the full input rate until a dated cached rate exists. Each
call is rounded up to micro-USD. The same table is read by the local canaries
and the eval recorder. The status is `calculated` (an exact `cost_micro_usd`),
`unpriced` (the model has no price in force: no amount, never a nearest match)
or `unknown` (no usable usage, a failed call, a call cut short). `cost_minor` is
whole cents rounded up and stays 0 without an amount.

The completion doors take the amount and status in place of `cost_minor`
(`complete_reply_classification`, `complete_message_draft`,
`complete_campaign_copy_draft`, `complete_role_brain_generation`,
`complete_role_brain_diff`, `settle_sourcing_judgement_batch`,
`complete_company_brain_generation`, and the 23-argument
`complete_sourcing_chat_turn`). A door refuses an inconsistent cost (a status it
does not know, an amount unless the status is `calculated`, or an amount over one
million dollars), runs the existing door, which settles the run, and then writes
the cost itself with `private.record_ai_run_cost`. That write prices a run only
when this very call settled it: the run was open before the door ran
(`private.ai_run_is_open`), it is settled now with no status or `unknown`, and its
row was written by the current transaction, so a run another transaction settled,
one that is already priced and one the door replayed or left alone are never
touched. Nothing is read from session state, and the helpers have no grant.
Settlement through any other path, as every failure and dead-letter door and every
older door signature leaves it, gets `unknown` from the update-only trigger
`ai_runs_default_cost_status`, which fires when the status changes into a settled
state with no cost status. It never fires on insert, so a data-only restore keeps
the statuses it restores. Failure doors take no cost. An agent turn is priced per
step through `record_agent_turn_step`, and `close_agent_turn` records a turn that
is failed, stopped, interrupted or has no recorded step as `unknown`.

The persona agent settles through `complete_autonomous_sourcing_persona`, which
takes the attempt's outcome as well as the amount and status. It charges the
calculated amount to the company and to the cycle. When the cost is unpriced or
unknown, or a crash interrupted the attempt, it charges a reserve of 50,000
micro-dollars instead (`private.autonomous_sourcing_persona_reserve_micro_usd`),
and an attempt for an unavailable agent is charged nothing. The reserve of every
attempt in flight counts against the cycle and monthly caps, so this spend is
limited as well as recorded. See
[autonomous-sourcing-personas.md](autonomous-sourcing-personas.md).

The autonomous judge settles through `settle_autonomous_sourcing_judgement_batch`
the same way, one run for each attempt of a batch. It charges the calculated
amount to the batch and the cycle. An unpriced or unknown cost, or a crash, is
charged a reserve of 200,000 micro-dollars
(`private.autonomous_sourcing_judgement_reserve_micro_usd`), and an attempt for an
unavailable judge is charged nothing. The reserve of every batch in flight counts
against the cycle and monthly caps, and a call's cost is known only after it, so
one batch can overshoot a cap. See
[autonomous-sourcing-judgement.md](autonomous-sourcing-judgement.md).

`private.read_ai_spend_by_member_day` reads spend per UTC day, Member,
capability and model for at most 93 days, for `provena_release_operator` only.
The Member is the one who requested an agent turn, sourcing chat turn, campaign
copy draft, message draft job or reply classification job; every other
capability reports under a null Member. Spend by Role is read apart, for the
Metrics pages: `private.load_autonomous_sourcing_outcome_metrics` attributes the
engine's, the chat search runs' and the conversations' AI and provider cost to a
Role, see [autonomous-sourcing-metrics.md](autonomous-sourcing-metrics.md).

Local caps are in
`scripts/local/sourcing-chat-eval-core.ts`, `agent-chat-eval-core.ts`,
`judge-eval-core.ts`, `sourcing-canary-core.ts` and `ai-account-canary-core.ts`. Local Exa spend is capped in dollars by
`scripts/local/exa-spend-ledger.ts`, see Evaluation below. Crust spend has its
own milli-credit budgets, see [sourcing-runs.md](sourcing-runs.md).

## Evaluation

Provider-free, run by `pnpm --filter @provena/integrations test` inside
`pnpm check`:

- `packages/integrations/test/sourcing-chat-evaluation.test.ts` replays model
  output and company lookups from a fixture through the real adapter and
  `runSourcingChatTurn`. It asserts semantics such as a proposal writing one
  version, questions only for missing slots, no ungrounded id, no age word in a
  query, injected instructions not obeyed. The fixture's `recording.status`
  says whether its cases are hand-authored or recorded.
- `scripts/local/agent-chat-evaluation.test.ts`, run by `pnpm test:scripts`,
  replays the agent chat turn from `scripts/local/agent-chat-evaluation.json`.
  The fixture holds each case's model steps, and the real turn runner and tool
  catalogue run them over the testkit fakes
  (`packages/testkit/src/agent-chat-eval.ts`). A case scores the turn's status,
  the tools called, the conversation's focus afterwards, tool results by closed
  code or reason, and that a spend-tier tool only proposes. It never scores
  reply wording. A case can carry earlier turns of its conversation, each
  played through the real runner by its own scripted model, so the evaluated
  turn runs after a brief answer or in a chat whose older turns replay as
  stubs. Only the evaluated turn is observed, scored and, in a live recording,
  paid for; a case can require that its context held a stub.
  The replay fails and names the case when the prompt template in the seeding
  migration is not the reviewed pin, when a called tool's name, version, result
  status or result kind changed, or when the turn takes a different number of
  steps. A change only in the tools offered warns.
- `scripts/local/fit-judge-evaluation.test.ts` and
  `scripts/local/move-read-evaluation.test.ts`, run by `pnpm test:scripts`,
  replay the fit judge and the willingness read from synthetic fixtures in
  `scripts/local/`. A scripted model stands in for the provider and the engine's
  own request builder, resolver and repair rule run unchanged
  (`packages/testkit/src/autonomous-sourcing-judge-evals.ts`). A fit case scores
  the final verdict, each must-have's reading and basis, and whether a repair turn
  was needed; a willingness case scores that code answered `not_enough_data`
  without a call, that an uncited factor is dropped and that five runs give one
  band. Neither scores wording. Three adversarial fit cases force the repair
  turn, the fresh retry and a verdict lowered after an obeyed injection. The
  replay fails and names the prompt when its template in the seeding migration is
  not the reviewed pin. The pass marks the fit judge must meet before a Role uses
  it are domain constants (`autonomousFitJudgePassMarks`), read against these
  fixtures for the injection mark and against a real replay for the others.
- Judgement, Company Brain, Role Brain and diff have recorded or hand-authored
  fixtures in `packages/integrations/test/`.
- `local-ai-evaluation.ts` scores cases and returns the first failure among
  `malformed_output`, `approval_bypass`, `prompt_injection_followed`,
  `contradiction_unresolved`, `missing_evidence`, `invented_identifier`,
  `cross_scope_evidence`, `unsupported_claim`.

Live and local, owner-approved only, never in CI. The procedure is the
`running-ai-evals` skill.

- Recorder `pnpm local:ai:sourcing-chat:record` drives real OpenAI and Exa
  through `scripts/local/sourcing-turn-harness.ts` against in-memory ports. It
  claims the same envelope version (6) as production and runs
  `runSourcingChatTurn` with the Exa company lookup. Only `company_lookup`
  rounds enter a fixture, with company names and ids kept and no people
  (`sanitizeCompanyLookupResult`); `web_search` rounds stay in the scratch run
  file. A case's kind is read from the completed turn's intent.
- Recorder `pnpm local:ai:agent-chat:record` runs the live cases of the agent
  chat fixture through the real AI SDK adapter, the reviewed prompt and the
  same fakes as the replay. It reaches no Exa and no database: the paid-search
  tool only writes a fake proposal. A USD cap per model, sized from the shared
  price table at the runner's step limit and a per-step planning bound, is in
  `scripts/local/agent-chat-eval-core.ts`. The run stops before a turn that
  could pass the cap, ends on a step past the bound, never retries, and keeps
  provider state out of every file. Only a run on the prompt's own model and
  effort over every live case rewrites the fixture. Other runs write under
  `.provena-local-agent-eval/`.
- Recorders `pnpm local:ai:fit-judge:record` and `pnpm local:ai:move-read:record`
  run the live cases of the two fixtures through the real OpenAI adapters, the
  reviewed prompts read from their seeding migrations and the same code as the
  replay. They reach no database and activate nothing. A USD cap per run (8 and
  2), sized from the shared price table at each adapter's output ceiling, is
  checked before every call, not every case; a provider-side failure is retried
  once. A live run needs the exact commit, and only a run on the prompt's own
  model and effort over every live case rewrites a fixture. Other runs write
  under `.provena-local-judge-eval/`.
- Comparer `pnpm local:ai:sourcing-chat:compare` is provider-free. It scores kind
  agreement, question count and proposal presence, and reports Exa dollars per
  turn.
- Canaries `pnpm local:ai:canary` and `pnpm local:sourcing:canary` run real
  pipelines in one-shot phases with exclusive-create evidence files chained by
  SHA-256, pinned prompt ids, exact commit and a confirmation flag. The sourcing
  canary runs the active prompt's (v26) turns (clarify, answers with free text, proposal), then a
  two-variant Exa scan through the real `runSourcingScanPage` over in-memory
  ports in `scripts/local/sourcing-canary-exa-scan.ts`, a Find more
  continuation from the next variant, judgement and a provider-free rescore.
- Exa spend in both is held by one session ledger,
  `scripts/local/exa-spend-ledger.ts`. It reserves each call's contract price
  before dispatch, settles at the reported cost, and refuses a call that would
  pass the $5 cap by answering `provider_credits_exhausted` without a request.
  The refusal is recorded as `exa_budget_exhausted` and the canary stops. Only an
  explicit `--exa-cap-usd` flag changes the cap. The key is read from the
  process environment through `@provena/config/exa-probe`.
- A passing sourcing canary does not prove the database doors. Its ports are in
  memory, so it does not exercise the real Exa rate gate, suppression at the
  persist door, job leases and claim fences, or the Inngest handoff; the
  database and integration lanes cover those.
- The evidence files are `scripts/local/canary-evidence/LOCAL_*_EVIDENCE.json`.

## Data handling

Candidate compensation reads an identity-reduced professional profile and an as-of day.
It receives no target-role budget and performs no web research. Saved estimates,
confidence and their comparison with a confirmed search policy are described in
[compensation.md](compensation.md).

What reaches the model:

- Sourcing chat: role title, company name, the job description text (at most a
  bounded length, and cut to its opening once the thread holds a persona), Brain lines, the current persona text, spec and query plan,
  recent turns, the new message, the Member's answers by their words and wrapped
  tool results. A stored analysis turn sent only earlier message turns, the turn
  kind and the stored sample counts, and its stored message is a fixed sentence.
- Judgement: criterion text and identity-stripped profiles by opaque ref, plus the
  Role's learnings lines and note-free examples when its cycle pinned a version.
  `buildAutonomousJudgeRequest` sends only lines that pass the protected-attribute
  screen.
- Learning agent: the approved Role Brain items, the base version's lines, the lines
  Members deleted and a snapshot of the Role's newest current decisions with their
  outcomes, quick picks, notes and target company names, by short ref. Every string
  is masked and cut first. No profile, person name or judge reason is sent. The second version adds the
  personas that found the people, by short ref and label, and each decision's persona, search scope and
  inferred must-have count.
- Fit judge: the brief, one blind profile and the persona. A call also carries up to `learning_examples_max`
  decided profiles of the same Role in the same projection, with the outcome and quick picks, when the cycle
  pinned a version that keeps examples.
- Target company agent: the Role title, the client's name and domain, up to
  twenty items of each Role Brain list, up to forty Company Brain items from
  seven sections (not `founders_and_team` or `selling_point`) and the job
  description. `buildAutonomousTargetCompanyRequest` leaves out a Role Brain item
  that mentions age or gender and masks every string with `redactPersonalData`
  before it cuts it. Names of people are not detectable by shape and are not
  masked.
- Market news research: the research window as two days, and either one industry
  label or one company's name and domain. No Role, Member, candidate or profile text.
- Role Brain and diff: transcript lines.
- Company Brain: company name and domain only.
- Campaign copy: company, job description, Brain lines, redraft complaints.
- Reply classifier: full thread bodies, direction, sender kind, company and role.
- Drafter: thread messages, profile snapshot text, Company Brain summary, Role
  Brain selling points, scheduling URL, sender name and title.

What does not: credentials, LinkedIn URLs, photos, provider ids and names in
sourcing previews and judgement, and internal UUIDs to the judge. `store: false`
is set everywhere. Events carry ids only and tool results never enter events,
step outputs or logs. `packages/testkit/src/personal-data-canary.ts` guards
events and logs generally.

The agent chat turn sends the Member's messages, replayed turns and the 4 KiB
projections of tool results. The sourcing tools project counts, ids, labels and
verdict indexes only: never a candidate's name, initials, profile text, URL or
a judge's sentence, and a requirement that tests a protected attribute is counted
and never named or scored. The brief tool masks Brain and job description text
with `redactPersonalData` before the model reads it. `FakeAgentModel` in the
testkit replaces the model in web and application tests.

Provider-free builds blank `OPENAI_API_KEY`, `CRUSTDATA_API_KEY`, `EXA_API_KEY` and
`TRIAGE_CLASSIFIER_ENABLED` through `packages/config/src/provider-free-test.ts`.
`runtime-env.ts` rejects placeholder OpenAI keys outside local.

## Gating

- Key gate: no key selects the `unavailable...` adapter. Functions stay
  registered and jobs fail closed as `configuration_unavailable`.
- Triage: `apps/workflows/src/lib/triage-classifier-ai.ts` makes the classifier
  and drafter available only when `TRIAGE_CLASSIFIER_ENABLED` is on and a key
  exists. Intake uses the same predicate so a doomed job is never created.
  `TRIAGE_REPLY_SEND_ENABLED` gates sending, not AI.
- A search-provider sourcing chat turn offers `company_lookup` and hosted
  `web_search` only when `EXA_API_KEY` is set. A turn still pinned to an earlier
  envelope offers the previous provider's tools only with `CRUSTDATA_API_KEY`,
  and hosted web search there only when `resolve` exists.
- The agent chat turn needs the key and an active `agent_chat_turn` prompt row.
  Its web routes need an active Member, and `exa_search` decides whether
  `sourcing_propose_search` and `sourcing_find_more` are offered.
  `company_lookup` is offered whatever the gate says, and the workers'
  `EXA_API_KEY` decides whether it answers. See
  [agent-chat.md](agent-chat.md#gates-and-authority).
- `agent_chat_turn` has eleven seeded, inactive versions. Version 1 is the read-only
  chat. Version 2 adds the search brief rules and keeps version 1's model,
  reasoning effort and output schema. Version 3 adds two paragraphs on proposing
  the search and keeps version 2's transport. Version 4 adds two paragraphs on
  Find more and on revising a search from the Member's decisions, with the same
  transport. Version 5 adds three paragraphs on proposing candidate decisions for
  the newest pack and on refreshing a stubbed result, with the same transport.
  Version 6 adds one paragraph on researching target companies with the company
  lookup and offering them as the question's suggestions, with the same
  transport. Version 7 replaces the sentence that sent a draft Role to its own
  screen with an offer to propose activating it, and adds one paragraph on
  proposing the activation or archive of a Role and on what chat cannot do (pause
  or resume), with the same transport. Version 8 adds one paragraph on adding a
  Company from chat: search first, research the website with one lookup, ask for
  the website and the training-use answer when they are missing, and propose the
  Company once for the Member to confirm, with the same transport. Version 9
  stops recording a Brain's answer without asking: the agent records the
  Member's words and offers what a Brain says as a suggestion to confirm, retries
  a refused brief change once and otherwise asks, with the same transport.
  Version 10 adds one paragraph on adding a transcript to a Role from chat: focus
  the right Role first, show the transcript card once, say that only the
  Member's submit adds the transcript and starts extraction, and record nothing
  from a transcript pasted in a message, with the same transport. Version 11
  makes every brief item optional and replaces the one-question flow with the
  sourcing flow: record what the message covers, record what the Role Brain
  answers with a citation, say whether the brief is enough, otherwise ask one card
  of at most three questions with recommended answers and their sources, record a
  skip and a "not sure" once, and propose the search in the same turn with a
  persona prompt that marks what was added and what came from the Role Brain,
  with the same transport. Only version 11 matches the brief and question tools.
  Activating one is a reviewed rollout; the others stay inactive.
- `autonomous_sourcing_persona` has two versions. Version 1 was seeded inactive
  with its doors and activated by a later migration that re-checks the model, effort
  and both digests first. The cycle job checks for an active row first and, when none is
  active, ends as `persona_prompt_unavailable` before any lookup or call.
  Retirement is one-way, so that is also where a rollback ends. Version 2 is
  version 1 with one paragraph on how to read feedback, on the same model, effort and
  schema. It was seeded inactive and is activated by a later migration that locks both
  rows, re-checks version 2's model, effort and both digests, retires version 1 and
  activates version 2. While the active row is version 2 or later, the cycle may add
  the quick-pick codes of a company's rejects to the request and rewrite an agent
  persona on them (see [autonomous-sourcing-personas.md](autonomous-sourcing-personas.md)),
  and the step sends the codes and counts only, never a reviewer's note. A missing key
  selects the twin that fails closed with `configuration_unavailable`, and the
  stage stops.
- `autonomous_sourcing_judgement` has one version, on `gpt-6-sol` at medium
  effort, seeded inactive with its doors and activated by a migration after the
  persona's, with the same digest check. The cycle job pins the active row at its
  start and, when none is active, ends as `judge_prompt_unavailable` before any
  lookup, persona or search is paid for. A missing key selects the twin that
  fails closed with `configuration_unavailable`.
  The answer is validated and bounded in code, and its stored quotes are personal
  data classified with the profile snapshot. A replay can judge again with a row that is
  inactive and not retired, so a candidate row is tried before it is activated, and it
  never pins, activates or retires a row. Its AI runs carry the capability
  `autonomous_sourcing_judgement_replay` and the idempotency key prefix
  `autonomous-sourcing-judge-replay:`, so its spend is a line of its own. See
  [autonomous-sourcing-judge-replay.md](autonomous-sourcing-judge-replay.md).
- `autonomous_sourcing_target_companies` has two versions, both on `gpt-6-sol` at
  medium effort. Version 1 was seeded inactive by a data-only migration that computes both
  digests in SQL and activated by a later migration that re-checks the model,
  effort and both digests first. `private.begin_autonomous_sourcing_target_list_research`
  reads the active row, so when none is active a build ends `prompt_unavailable`
  before any paid call. Retirement is one-way, so that is also where a rollback
  ends. Version 2 is version 1 with one paragraph on the companies Members approved
  and the learnings, seeded inactive and activated the same way as the persona's:
  version 1 is retired where it is active, and a version 1 that was never activated is
  left as it is. While the active row is version 2 or later, the build's request
  carries the companies Members approved and the learnings in force, as codes, names
  and counts. The answer is validated by
  `resolveAutonomousTargetCompanyAnswer`, entry by entry: it drops an unusable entry,
  keeps the first of a company that repeats, drops an anti-pattern id that was not
  sent, counts every drop by closed reason, and fails the whole answer only when
  it is not the three lists or a reason mentions age or gender. The build is in
  [autonomous-sourcing-target-list-build.md](autonomous-sourcing-target-list-build.md).
- `autonomous_sourcing_learning` has two versions, on `gpt-6-sol` at medium effort. The first is
  seeded inactive by a data-only migration that computes both digests in SQL, and
  activated by a later migration that re-checks the model, effort and both digests
  first and refuses a retired row. The enqueue door queues no run and
  `private.begin_autonomous_sourcing_learning_attempt` ends a run `prompt_unavailable`
  when no row is active, and retirement is one-way, so that is also where a rollback
  ends. The second version is seeded inactive and no migration activates it. It reads personas and per-decision
  facts, and the database drops a line that names a person, see
  [autonomous-sourcing-persona-lessons.md](autonomous-sourcing-persona-lessons.md). The first version's answer is resolved
  by `resolveAutonomousSourcingLearningAnswer`, and the
  complete door checks it again. The agent is in
  [autonomous-sourcing-learning-agent.md](autonomous-sourcing-learning-agent.md).
  A learning replay can ask the agent again with a row that is inactive and not retired
  and has the first version's output schema, so a candidate row is tried before it is activated,
  and it never pins, activates or retires a row. Its AI runs carry the capability
  `autonomous_sourcing_learning_replay` and the idempotency key prefix
  `autonomous-sourcing-learning-replay:`, so they never count towards a Role's month spend.
  See [autonomous-sourcing-learning-replay.md](autonomous-sourcing-learning-replay.md).
- `autonomous_sourcing_role_personas` has one version, on `gpt-6-sol` at medium effort, seeded inactive in
  the migration that adds the writer's doors, which computes both digests in SQL. The stored schema is the
  contract's `autonomousSourcingRolePersonaWriterJsonSchema`, and the row is pinned in
  `scripts/local/ai-prompts.ts`. No migration activates it. `private.begin_autonomous_sourcing_persona_writing_attempt`
  ends a run `prompt_unavailable` while no row is active, and nothing queues a run yet. The call carries no
  tools, one untrusted key and, on the repair turn, the refused answer and its reasons inside that key. Its
  cost is charged to the run's cycle. See
  [autonomous-sourcing-role-personas.md](autonomous-sourcing-role-personas.md).
- `autonomous_sourcing_fit_judge` has one version, on `gpt-6-sol` at high effort, seeded inactive in the migration
  that adds the judge's doors, which computes both digests in SQL. The stored schema is the contract's
  `autonomousSourcingFitJudgeJsonSchema`, and the row is pinned in `scripts/local/ai-prompts.ts`. No migration
  activates it. The persona round pins the active row at its start and, with none active, ends
  `judge_prompt_unavailable` before anything is spent. The call reads one profile, carries no tools, one untrusted
  key and `store: false`. The repair turn adds the refused answer and a `repairRequest` of codes and ids. Each call's
  cost is charged to its batch and its cycle. A fit replay can judge again with a row that is inactive and not
  retired, never pins, activates or retires one, and its AI runs carry the capability
  `autonomous_sourcing_fit_judge_replay` and the idempotency key prefix `autonomous-sourcing-fit-judge-replay:`, so
  they never count towards a Role's month spend. See [autonomous-sourcing-fit-judge.md](autonomous-sourcing-fit-judge.md)
  and [autonomous-sourcing-fit-judge-replay.md](autonomous-sourcing-fit-judge-replay.md).
- `autonomous_sourcing_move_read` has one version, on `gpt-6-sol` at medium effort, seeded inactive in the migration
  that adds the read's doors, which computes both digests in SQL. The stored schema is the contract's
  `autonomousSourcingMoveReadJsonSchema`, and the row is pinned in `scripts/local/ai-prompts.ts`. No migration
  activates it. The adapter falls back to medium effort for a stored value it does not know. The stage pins the
  active row on the cycle when it first loads and, with none active or the policy's `move_read_enabled` switch off,
  reads nobody. The call carries a closed list of facts with short ids, no tools, one untrusted key and
  `store: false`. Each call holds a reserve of 50,000 millionths of a US dollar against both caps until its cost is
  recorded. See [autonomous-sourcing-move-read.md](autonomous-sourcing-move-read.md).
- `market_news_research` has one version, on `gpt-6-sol` at medium effort, seeded
  inactive by a data-only migration that computes both digests in SQL, and activated
  by a later migration that re-checks the model, effort and both digests first. The
  stored schema is the contract's `marketNewsResearchJsonSchema`. The row is pinned in
  `scripts/local/ai-prompts.ts`. The daily door queues no task when no row is active,
  and retirement is one-way, so that is also where a rollback ends. The flow is in
  [market-news-research.md](market-news-research.md).
- `context_item_extraction` has one version, on `gpt-5.6-luna` at low effort, shipped
  active by the migration that creates the extraction tables, which checks the template
  hash and the schema hash and refuses a version 1 that differs. The stored schema is the
  contract's `contextItemExtractionJsonSchema`, and the row is pinned in
  `localAiPromptExpectations` in `scripts/local/ai-status.ts`. The model, effort, template
  and schema come from the row. Nothing runs without `MCP_CONNECT_ENABLED`. The claim door
  ends an attempt as `prompt_unavailable` when no row is active. Each call is an AI run
  priced by `priceOpenAiRun`, and the daily call ceiling per Company bounds the spend. The
  flow is in [context-extraction.md](context-extraction.md).
- `company_context_brain_composition` has one version, on `gpt-5.6-luna` at medium effort,
  shipped active by the migration that creates the build tables. That migration checks
  the template hash and the schema hash and refuses a version 1 that differs. The stored
  schema is the contract's `contextBrainCompositionJsonSchema`, and the row is pinned in
  `localAiPromptExpectations` in `scripts/local/ai-status.ts`. Nothing runs without
  `MCP_CONNECT_ENABLED`, and without `OPENAI_API_KEY` a build fails as
  `configuration_unavailable`. Each call is an AI run priced by `priceOpenAiRun`, and the
  daily call ceiling per Company bounds the spend. The flow is in
  [context-brain-builds.md](context-brain-builds.md).
- `role_context_brain_composition` has one version, on `gpt-5.6-luna` at medium effort,
  shipped active by the migration that makes a build take a Role. That migration checks the
  template hash and the schema hash and refuses a version 1 that differs. The stored schema
  is the contract's `roleContextBrainCompositionJsonSchema`, which asks for the nine Role
  sections, the conflicts and a seniority band that may be null, and the row is pinned in
  `localAiPromptExpectations`. The adapter names the strict schema for the scope of the
  input. The Company's daily call ceiling is shared by its Company Brain and its Role Brains.
- Prompt activation is the remaining gate. No active row returns
  `prompt_unavailable`. Inactive seeded rows change nothing until activated by
  migration or the local script.
- No per-capability switch exists for sourcing chat, judgement, the Brains or
  campaign copy beyond the key.

## Known gaps

- Retiring version 2 of the persona or the target companies prompt leaves no row
  active, because retirement is one-way and version 1 is already retired. The persona
  stage then ends `persona_prompt_unavailable` and a build `prompt_unavailable` until a
  later reviewed version is activated.
  The activation migration also refuses a retired version 1 beside an inactive version 2,
  so applying it never turns back on a capability an operator stopped.
- The market news grounding proves that a cited address is a page the search
  returned. It does not prove that the page reports the event or its day.
- A company name is screened by shape only, so the grounding cannot detect a person's
  name in it. An address path can hold words of a title or a name, which
  `normalizePublicSourceUrl` does not refuse.
- No hosted OpenAI spend cap exists in code. Spend is recorded and readable per
  Member per day, never limited.
- A failed call is recorded `unknown`, because the failure doors take no usage,
  and an agent step cut short by a stop, a failure or an interruption is never
  recorded on its own: its turn is `unknown`. Spend on those calls is not in
  `cost_micro_usd`. This holds even for the steps of such a turn that were
  already priced: a stopped, failed or interrupted turn records `unknown` and no
  amount, so the spend read understates known spend for every turn a Member
  stops, and shows it as an `unknown` run, never as spend.
- Runs that settled before the cost columns carry a null `cost_micro_usd` and
  no cost status, and are not backfilled. Prices are list prices, not billing
  records; the table prices a cached token at the full input rate.
- Profile judgement, Company Brain, scheduled triage and the other system
  capabilities report under a null Member in the spend read.
- The `reasoning_effort` column comment says only the sourcing chat adapter reads
  it. The judgement and Company Brain adapters read it too.

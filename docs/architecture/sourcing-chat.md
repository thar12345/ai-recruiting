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

## Tables

| Table                               | Role                                                                            |
| ----------------------------------- | ------------------------------------------------------------------------------- |
| `app.sourcing_chat_turns`           | Message, status, base and result versions, preview, estimate, sources, credits. |
| `app.strategies`                    | Thread. One active turn per thread.                                             |
| `app.strategy_versions`             | Immutable specs written by completed turns.                                     |
| `app.ai_runs`, `app.ai_run_sources` | Prompt pin, token counts, source versions.                                      |
| `app.crust_token_rate_gate`         | Singleton pacing gate.                                                          |

A turn stuck past its lease is dead-lettered lazily by the next request.
Question-bundle answers are rebuilt in SQL from stored options by the door
introduced in `supabase/migrations/20260928000000_sourcing_chat_questions_estimate.sql`.

## Known gaps

- The sourcing chat adapters write `costMinor: 0`. No code in the repository
  prices OpenAI usage into `ai_runs.cost_minor`. See [ai-platform.md](ai-platform.md).

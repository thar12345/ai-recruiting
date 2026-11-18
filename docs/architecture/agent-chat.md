# Agent chat

One agent answers a Member in a streamed turn that `apps/web` runs. It calls
tools that act with the Member's own permissions, and it only proposes an action
that spends money until the Member confirms it on a card. It is a different
system from the per-Role chat in [sourcing-chat.md](sourcing-chat.md), which
runs in `apps/workflows`.

## Flow

1. The browser posts to `POST /api/chat/turns`. The route file is
   `apps/web/src/app/api/chat/turns/route.ts`. It runs on the Node runtime, is
   dynamic and sets `maxDuration` to 300 seconds.
2. The handler `apps/web/src/app/api/chat/turns/handler.ts` checks, in order, the
   active Member, the chat gate, the configuration, the origin, the content
   type, the body and then `OPENAI_API_KEY`. A missing key is refused with
   `configuration_unavailable` before anything is written. Every refusal is a
   closed code with a fixed HTTP status.
3. `requestAgentTurn` calls `private.request_agent_turn`. In one transaction the
   door replays a repeated idempotency key, creates the conversation when the
   turn starts one, inserts the `app.ai_runs` row for the active `agent_chat_turn`
   prompt, inserts the running turn with a runner token and a lease of 330
   seconds, and inserts the Member message and the `agent.turn_requested` audit
   row. A retry adds no second message. The door refuses when another turn is
   running in the conversation, when the Member has three turns running or
   started 30 in ten minutes, when the chat is archived, or when no prompt is
   active (`prompt_unavailable`).
4. The handler builds the toolbox and starts `runAgentTurn` in
   `packages/application/src/agent-turn-runner.ts`. `after()` keeps the run alive,
   and the turn is saved even when the browser disconnects. The response is an AI
   SDK UI message stream from `apps/web/src/features/chat/runtime/turn-stream.ts`.
   See [web-application.md](web-application.md#app-router-structure) for how the
   shell draws it.
5. The runner reads its context once through `private.load_agent_turn_context`.
   Each step, tool call and settle goes through a door fenced on the runner token.
   A Stop, an expired lease or a revoked Member loses the fence and ends the writes.
6. The turn ends `succeeded`, `failed`, `cancelled` (a Stop) or `interrupted`.
   The Stop is `apps/web/src/features/chat/runtime/stop-agent-turn-actions.ts`. A
   turn whose lease has passed becomes `interrupted` the next time its
   conversation is touched, through `private.interrupt_expired_agent_turns`. No
   sweep does it.

## Runtime and limits

The runner owns every rule and imports no SDK. The tools carry no `execute`, so
the model never runs one. The limits are `agentTurnRuntimeLimits` in
`packages/application/src/agent-model-port.ts` and `agentContextLimits` in
`packages/application/src/agent-context.ts`.

| Limit               | Value                                                                                                                         |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Steps per turn      | 8. The last step must answer in text.                                                                                         |
| Forced final step   | Fewer than 45 seconds before the soft deadline, or 16 tool calls made.                                                        |
| Soft deadline       | 240 seconds, then the turn fails with `turn_deadline_exceeded`.                                                               |
| Stop check          | Every 1.5 seconds, through `private.load_agent_turn_control`.                                                                 |
| One tool call       | 30 seconds, then the call settles `unavailable` with `tool_timeout`.                                                          |
| Tool calls per turn | 16. The database holds the same cap on `app.ai_runs` and `app.agent_turns`.                                                   |
| Concurrency         | Up to 4 `read` and `ai_work` calls at once. Every other tier runs alone, in order.                                            |
| Replay window       | 6 earlier turns in full and 20 read. Older ones replay as stubs. A stub says to reload only a read tool the turn is offered.  |
| Replay budget       | An estimate of 48,000 tokens. Over it the oldest stubs go, then the oldest full turns down to 2, then `context_too_large`.    |
| Member message      | 1 to 8,000 characters, checked by `private.request_agent_turn` and `app.agent_messages`.                                      |
| Stored tool payload | Input at most 16 KiB. Result at most 256 KiB for the screen and 4 KiB for the model. `app.agent_tool_calls` checks all three. |

What the model sees:

- `buildAgentTurnInput` builds the messages. Only the prompt and the Member's
  words are unwrapped. A tool result is wrapped as `untrustedToolResult`, and
  replay keeps only its 4 KiB projection.
- What settled while the Member was away is one `untrustedContext.systemNotes`
  message before the Member's words: the newest ten database-written lines of ids
  and state words for a settled proposal or job.
- Encrypted reasoning is replayed only inside the turn that produced it.
- An older turn replays as a stub: the Member's words, the answer text and one
  line per tool call, `[earlier: <tool> → <result kind or status>]`. The line ends with
  `; call <tool> to reload` only for a tool that is at the `read` tier and is
  offered to this turn, which the runner reads from the toolbox for the
  conversation's focus. No other tier is hinted: a stub of an `ai_work`, write
  or spend tool never invites a repeat, and a read tool the turn is not offered
  is not hinted either.

The model adapter is `packages/integrations/src/agent-chat/ai-sdk-agent-model.ts`.
It makes one `streamText` call per step with `store: false` and offers no hosted
tool. `apps/web/src/server/agent-chat-model.ts` is the only web file that reaches
it, and it fails closed without the key.

`private.record_agent_turn_step` prices each step, and `private.close_agent_turn`
copies the turn's result to `app.ai_runs`. `scripts/operators/ai-spend.ts`, run as
`pnpm ai:spend`, reads `private.read_ai_spend_by_member_day`. See
[ai-platform.md](ai-platform.md#cost-and-usage-accounting).

## Components

| Layer       | Files                                                                                                                                                                                                                                                                 |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Application | `packages/application/src/agent-turn-runner.ts`, `agent-context.ts`, `agent-conversation.ts`, `agent-proposed-action.ts`, `agent-proposal-confirmation.ts`, `agent-job-watch.ts`, `agent-audit-context.ts`, `sourcing-brief.ts`                                       |
| Tools       | `packages/agent-tools/src/`                                                                                                                                                                                                                                           |
| Contracts   | `packages/contracts/src/agent-tool-results.ts`, `agent-chat-turn.ts`                                                                                                                                                                                                  |
| Adapter     | `packages/integrations/src/agent-chat/ai-sdk-agent-model.ts`                                                                                                                                                                                                          |
| Database    | `packages/database/src/agent-conversation-repository.ts`, `agent-proposed-action-repository.ts`, `agent-job-watch-repository.ts`, `agent-sourcing-read-repository.ts`, `agent-sourcing-brief-repository.ts`, `agent-audit-context.ts`, `chat-pilot-repository.ts`     |
| Web         | `apps/web/src/app/api/chat/`, `apps/web/src/app/(workspace)/chat/`, `apps/web/src/features/chat/` (the pack panel is `pack-panel*.ts`, `pack-decision-actions.ts` and `components/pack-*.tsx`; the search prompt card is `components/sourcing-search-proposal-*.tsx`) |
| Workflow    | `apps/workflows/src/inngest/redact-agent-transcripts.ts`                                                                                                                                                                                                              |

The transcript draws only some tool results as cards
(`apps/web/src/features/chat/conversation-card-visibility.ts`, applied to the
saved and live turns together in `conversation-view.tsx`). Drawing every call
gave about four cards a turn on local sourcing chats, the brief twice with
almost nothing changed, and a refusal card for each step the agent recovered
from.

- **Always drawn:** cards the Member acts on (question cards, search, find-more,
  run, decision, activation, archive and company proposals, Role drafts,
  transcript requests) and results only a Member's question leads to (company
  lists, candidate profiles, packs, run verdicts, feedback, Role choices and
  lists, the focus line). A search proposal a newer one replaced is drawn as one
  line ("Replaced by a newer search") that opens the card.
- **Drawn on a turn that did no sourcing work:** the Role, Role Brain, Company
  and Company Brain reads, the last of each kind, where they answer the Member.
- **The brief:** at most one card a turn, the turn's last brief once the turn
  settles. It is drawn when something was saved to it and its items differ from
  the brief drawn before it, or on a turn that did no sourcing work. Rows that
  changed since the brief drawn before carry an "Updated" badge.
- **Never drawn:** company lookups, the title and identity lines, and any
  refused, unavailable or conflicting call; the agent's reply says what
  happened.

What a settled turn leaves out is listed under a collapsed "What I checked (n)"
that opens the cards. While a turn runs, the line under it names the step its
newest undrawn call is on ("Looking up companies", "Reading the Role Brain"),
and the brief and the reads wait until the turn settles.

## Storage and retention

PostgreSQL holds every part of a chat. Each table is written only through its
`private.*` doors and is `exported` in
`infrastructure/backups/production-classification.json`. Columns, states and
doors are in [data-model.md](data-model.md#agent-chat) and
[data-model.md](data-model.md#state-machines-and-their-doors).

| Table                        | Holds                                                                                                              |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `app.agent_conversations`    | A Member's chat: title, optional focus, visibility, archive state, version.                                        |
| `app.agent_turns`            | One request and its answer. Its runner token and lease are the fence.                                              |
| `app.agent_messages`         | Member, assistant and system lines.                                                                                |
| `app.agent_tool_calls`       | Each call's input, full result, model projection and, for a company lookup, when it was sent and what Exa charged. |
| `app.agent_proposed_actions` | One action the agent proposed, with its payload hash and status.                                                   |
| `app.agent_job_watches`      | A chat's watch on a background job it started.                                                                     |
| `app.agent_sourcing_briefs`  | Append-only versions of one Role's search brief in one chat.                                                       |
| `app.chat_pilot_members`     | The Members enrolled in the chat pilot. No web code reads it: every active Member gets the chat.                   |
| `app.chat_rollout_policy`    | The one row that turned the chat on for every active Member. No web code reads it.                                 |

- Focus is an optional Company and Role pair. The Member sets it through
  `private.set_agent_conversation_focus`, and the agent sets it with `focus_set`.
  An archive is refused while a turn runs.
- Visibility is `private` or `link`. The doors let any active Member read a `link`
  chat, and the web shows it to any active Member.
- `private.find_agent_conversation_for_role` gives the web the owner's newest chat
  about a Role that is not archived, by `last_activity_at`, or none. It reads only
  the actor's own conversations, whatever their visibility, and refuses a Role of
  an inactive or archived Company with `role_not_found`. The Role's Sourcing tab
  uses it to offer Continue or Start. Start links to `/chat?role=<id>`, which
  preselects the Company and Role in the home's pickers when the Role is a focus
  option and stores nothing until the first message names the focus.
- No door deletes a conversation, a turn, a message or a tool call.
- `private.redact_expired_agent_transcripts` redacts a tool call that touched
  personal data 12 months after it finished, and refuses a worker clock more than
  five minutes ahead. [data-model.md](data-model.md#personal-data-classification)
  lists what it replaces and keeps.
- `redact-agent-transcripts-v1` runs it daily at 04:37 UTC with `concurrency` 1 and
  5 retries, in batches of 250 up to 120 batches or 120 seconds. It is
  `apps/workflows/src/inngest/redact-agent-transcripts.ts`.
- Suppression is looked up when a conversation loads and is never stored on a
  call. `private.load_agent_conversation` returns `checkedPersonIds` and
  `suppressedPersonIds`. `apps/web/src/features/chat/components/suppression-gate.tsx`
  offers a contact action only for a person who was checked and is not suppressed.

## Tools

The catalogue is `packages/agent-tools/src/catalogue.ts`. The tier and scope
lists are in `packages/agent-tools/src/contract.ts`.

| Tool                                                                              | Tier                 | Scope   | Personal data | Gate         |
| --------------------------------------------------------------------------------- | -------------------- | ------- | ------------- | ------------ |
| `whoami`                                                                          | `read`               | none    | none          | None.        |
| `companies_search`, `companies_get`, `roles_list`, `roles_get`, `roles_get_brief` | `read`               | none    | none          | None.        |
| `companies_get_brain`                                                             | `read`               | none    | none          | None.        |
| `company_lookup`                                                                  | `ai_work`            | none    | none          | None.        |
| `roles_list_open`                                                                 | `read`               | company | none          | None.        |
| `sourcing_list_packs`, `sourcing_get_brief`, `sourcing_explain_run`               | `read`               | role    | none          | None.        |
| `sourcing_get_feedback`                                                           | `read`               | role    | none          | None.        |
| `sourcing_get_pack`, `candidate_get_profile`                                      | `read`               | role    | candidate     | None.        |
| `focus_set`, `conversation_rename`                                                | `internal_edit`      | none    | none          | None.        |
| `roles_create_draft`                                                              | `internal_edit`      | company | none          | None.        |
| `sourcing_update_brief`, `sourcing_ask_question`                                  | `internal_edit`      | role    | none          | None.        |
| `sourcing_propose_search`, `sourcing_find_more`                                   | `spend`              | role    | none          | `exa_search` |
| `sourcing_propose_decisions`                                                      | `candidate_decision` | role    | candidate     | None.        |
| `roles_propose_activation`, `roles_propose_archive`                               | `hard_to_undo`       | role    | none          | None.        |
| `companies_create`                                                                | `hard_to_undo`       | none    | none          | None.        |
| `roles_request_transcript`                                                        | `read`               | role    | none          | None.        |

- `selectOfferedTools` in `packages/agent-tools/src/select-offered-tools.ts`
  drops a tool whose gate is closed, a `company` tool while the chat has no
  Company in focus and a `role` tool while it has no Role.
- `defineAgentTool` in `packages/agent-tools/src/runner.ts` fixes the order of one
  call: the gate, the input schema, the focus and target check, `run`, the output
  schema, and a model projection of at most 4 KiB. A refusal reason is a token.
  A proposed result gives the model the tool's own projection, which must name
  the proposal and say `proposed`, so a result never reads as an action that
  happened.
  A tool that returns candidate or contact data declares `personalData` and a
  `subjects` function, and the runner keeps the lowercase person ids, at most 500.
- `focus_set` and `conversation_rename` change the conversation itself. Both read
  the lock version through `private.load_agent_conversation_head` and write
  through the compare-and-set doors. `conversation_rename` never replaces a title
  the Member chose. `focus_set` names no target, so the focus check does not
  apply to it, and the runner applies the focus it returns once the call is saved.
- `roles_list_open` and `roles_create_draft` are the first `company` tools. The
  first lists the focused Company's draft, active and paused Roles as a picker.
  The Member's pick is a chat message, and the agent then calls `focus_set`.
- `roles_create_draft` runs `createDraftRole` from
  `packages/application/src/role-intake.ts` for the focused Company, so the Role
  is a `draft` assigned to the Member. A link is read through
  `ToolContext.jobDescriptions`, which the handler fills with the resolver from
  `apps/web/src/server/job-description-resolver.ts`, after the preflight door and
  outside any transaction. An unreadable link refuses with `invalid_input` and
  writes nothing, and a `timeout` is `unavailable` and retryable. The tool then
  writes the new focus itself through the head and focus doors, because
  `focusAfter` only changes the runner's copy. A lost lock leaves the focus and
  reports it. No door discards a Role, so undoing it is archiving it from the Role
  page.
- `companies_get_brain` reads a Company's Brain by Company id and needs no Role.
  It calls `loadCompanyIdentityById` and `loadCompanyBrainState` from
  `packages/application/src/company-brain.ts`, the doors the Company page uses,
  so an inactive Member pair or an unknown or archived Company refuses, and the
  focus check refuses a Company other than the focused one. The result carries
  the content and research states, the item count of each section and masked
  item text. A summary takes the first item of every section before the second
  of any, and `section` reads one section. The web process reads the item
  sources, ids and stable keys but the tool drops them, and the card draws states
  and counts, never the text.
- `company_lookup` searches companies on the web, unlike `companies_search`,
  which finds the client Companies in Provena. The web holds no Exa key, so the
  handler binds `ToolContext.providers.companyLookup` to the turn and tool call and
  sends it to the workflows app's internal company-lookup route. The tool has no
  gate: the route answers `unavailable` before any database call or spend when
  the workers have no `EXA_API_KEY`, and that key is its only switch. The route runs
  `runAgentCompanyLookup` (`packages/application/src/agent-company-lookup.ts`): it
  refuses a query that asks for an age or gender, waits for the shared Exa gate
  (up to eleven tries of at most two seconds each, and only while a provider
  call still fits the 20-second budget: a turn's lookups start together and the
  gate admits one per interval, so with three tries the fourth of five parallel
  lookups was refused unsent), calls `private.begin_agent_company_lookup`
  (which takes the turn lock, marks the call dispatched and refuses an eleventh
  lookup in a turn), makes one Exa call, records the cost with
  `private.record_agent_company_lookup_cost`, and on a 429 records the cooldown
  from Retry-After. A call is never retried, and a call already marked dispatched
  is never sent again. A row with no id, an id over 64 characters or a name that
  is not a plain label is dropped, and every text and number is held to the
  response schema's own limits (UTF-16 units, never inside a surrogate pair;
  a number past its range becomes null), so a paid answer is never rejected as
  malformed. The whole call, gate waits included, has a 20-second budget counted
  from the route's start; the web client waits 22 seconds and the route's
  `maxDuration` is 25 seconds. The result lists each company's
  `providerCompanyId` and name, which are the only companies a brief may name,
  and each company's own `domain` when the result names one. The Exa adapter
  keeps the result's `url`, and `runAgentCompanyLookup` reduces it to a bare host
  with `normalizeCompanyWebsiteDomain`. A host that is an aggregator, a link
  shortener, an IP literal or longer than 100 characters becomes null, so the
  model is never handed a profile page as a company's website. The field is
  optional in the contract, so a stored result from before it still parses.
- `companies_create` proposes a new client Company from a name, an optional
  domain and a training-use answer of `allowed` or `denied`. It writes nothing
  itself: no door archives a Company or edits its name or domain, and the domain
  steers paid Company Brain research, so the tool is `hard_to_undo` and only
  proposes. It reduces the domain to a bare host, validates name, domain and
  training use with `normalizeRoleCompanySelection`
  (`packages/domain/src/role-intake.ts`), and refuses `state_conflict`
  (`company_already_exists`) when `searchActiveRoleCompanies` finds an active
  Company of the same name. That check is advisory; the Company door decides.
  The card shows exactly the name, domain and training use the payload holds.
  Training use is never defaulted by the tool: its input requires `allowed` or
  `denied`, and the Company page can change the stored answer later. The tool
  needs no focus and has no gate.
- `roles_request_transcript` shows the Member a card where they paste or upload a
  Role's intake transcript. It takes only the Role id and writes nothing. It
  reads the Role's identity and the state of its Role Brain, refuses an archived
  Role (`state_conflict`, `role_archived`) and a Role whose Company is inactive
  (the brief read answers not found), and answers `mode` `extract` when the Role
  has no Role Brain and `refine` otherwise. The result holds the Role, its
  Company, the mode and the Role Brain state, never a transcript, and the model
  reads the same with `status` `awaiting_member_submission`, so it cannot take
  the card for an added transcript. The tool is offered only while a Role is in
  focus, and a Role other than the focused one is refused `role_outside_focus`.
- The transcript card
  (`apps/web/src/features/chat/components/role-transcript-card.tsx`) is the
  Member's own action and their confirmation, so there is no proposal. Submit
  calls `submitChatRoleTranscriptAction`
  (`apps/web/src/features/chat/role-transcript-actions.ts`), which re-checks the
  active Member and the chat pilot, takes exact form keys, requires a
  conversation that is the Member's own and not archived (the head door answers
  its owner alone), and for a file reads the Role and refuses an archived Role or
  an inactive Company before anything reaches Storage. It parses with the Role
  page's parser and limits, then runs `submitRoleTranscriptForExtraction`
  (`packages/application/src/role-brain-transcript-extraction.ts`). A teammate
  reading a shared chat, and anyone reading an archived one, sees the card
  without a form. The transcript goes from the browser to the action, the record
  door and, for a file, the private bucket; it is never a chat message, a tool
  input or result, a proposal, an event or a log line, and the card never sends a
  message of its own.
- `submitRoleTranscriptForExtraction` records the transcript through
  `recordRoleTranscript`, reads the Role Brain workspace afterwards so the lock
  version is current, then requests `generate-role-brain-v1` when the Role has no
  current Role Brain and a `generate-role-brain-diff-v1` comparison against the
  current version otherwise. Both write a job and an outbox event and call no
  provider, and the action wakes the outbox. A transcript that is recorded while
  the extraction is not queued (no active prompt, a job already running, a
  Role Brain that changed) is returned as `not_requested` with its code and the
  recorded version stays; the card says the transcript was added but extraction
  did not start. The card holds two client keys: the transcript key replays one
  version and the extraction key one job. New content renews both, and Try
  extraction again renews only the extraction key.
- The card follows the extraction through `GET /api/roles/[roleId]/role-brain/status`
  (`apps/web/src/app/api/roles/[roleId]/role-brain/status/route.ts`), which
  projects the Role Brain and comparison workspaces the Role page reads into
  tokens and counts: approval state, current version number, item count and the
  newest job and comparison with their status and error code. The poll follows
  `apps/web/src/lib/poll-schedule.ts` and stops at done, failed, replaced by a
  newer transcript, a refusal or its ceiling. The Role Brain is approved on the
  Role's page, and the agent is not told when an extraction finishes.
- The search brief is the answers a search can use before one is proposed:
  target companies, company type, excluded companies, location, seniority,
  education, compensation and must-haves
  (`packages/domain/src/sourcing-brief.ts`,
  `packages/contracts/src/sourcing-brief.ts`). No item is required. Each is
  answered, left open, or skipped as "no preference" or "not sure" (`unknown`).
  A search requires a saved brief, a current Role Brain approval, and no
  question card with an item still
  open (`sourcingBriefReadiness` takes
  the Role Brain state and returns the `blockers`, the `openItems` and `ready`).
  A blocker is one of the three Role Brain lock reasons or `question_waiting`.
  An open or skipped item blocks nothing. The Role Brain fills what it can and
  the Member checks those answers when they approve the search prompt. Education
  is in play only when a Role Brain must-have cites it, the Member requires it,
  or it is resolved; its `requiredBecause` now means only "compile it as a
  requirement, not a preference". A brief asks at most six question cards
  (`sourcingBriefMaximumAskedQuestions`), `sourcingBriefQuestionsLeft` counts the
  rest, and the progress total never passes six. Only the Role in the chat's
  focus has a brief, and an archived Role has none. A brief can be written only
  while the Role's current Role Brain is approved, the requirement that unlocks
  the Sourcing tab.
- The stored brief is `schemaVersion` 2 (`sourcingBriefV2Schema`). Each item adds
  a `skipReason` (`no_preference` or `unknown`, set exactly when the item is
  skipped) and `citations`, the Role Brain lines (version, section and ordinal;
  an ordinal counts within its section) an answer from the Role Brain rests on. A
  citation sits only on an answered item whose source is `role_brain`, or on
  must-haves with a Role Brain entry, and names the Role Brain version the brief
  is for. An answer stored without a citation stays valid until it changes. A
  `company_type` item (industries, funding stages, money raised, growth) sits
  after the target companies and is asked, counted and shown like the others.
  `askedQuestionCount` holds how many questions the agent asked, up to six; the
  ask tool raises it by the questions of each card and a search does not reset
  it. A stored version 1 brief is
  upgraded on every read by `sourcingBriefStoredSchema` with the same answers: a
  skip becomes `no_preference`, nothing is cited and `company_type` is open. Every
  write parses `sourcingBriefV2Schema`, so a version 1 brief is refused on save
  and the database door accepts both versions. The door compares stored JSON, so
  `saveSourcingBrief` returns `unchanged` itself when the brief to save equals the
  upgraded stored version 1 brief.
- `sourcing_get_brief` and `sourcing_update_brief` read and write it through
  `loadSourcingBrief` and `saveSourcingBrief` in
  `packages/application/src/sourcing-brief.ts`. `loadSourcingBrief` returns the
  brief without readiness, because readiness needs the Role Brain's state; every
  tool reads the Role Brain through `loadAgentRoleBrief` and calls
  `sourcingBriefReadiness`. A save builds the whole next version from the stored
  one, parses it, refuses age or gender wording the Member did not write (text
  from the Role Brain is always screened, and so is the free text of a company
  type), checks an education citation against the Role Brain, checks the
  citations of an agent write (below), holds every company newly added to the ids
  an ok `company_lookup` of this chat returned (a company the stored brief
  already holds stays valid, because the grounded read returns only the newest
  500), replaces each name with the lookup's, and calls
  `private.save_agent_sourcing_brief`, which repeats the grounding, compares the
  version the writer read and writes `agent.sourcing_brief_saved` with the version
  and source only. An agent write must come from a running call of the update
  tool, and a Member's write is refused while a turn runs. Every call runs inside
  `withAgentContext`, so the audit row names the turn and the call.
- An answer the Role Brain filled cites the lines it read.
  `sourcingBriefCitationProblem` runs on the items an agent write added or
  changed that rest on the Role Brain (an answered item whose source is
  `role_brain`, or must-haves with a Role Brain entry) and refuses with
  `sourcing_brief_role_brain_citation` and one problem: `citation_missing`,
  `citation_wrong_version` (a version other than the brief's or the current one,
  or a Role Brain that is not approved), `citation_section_mismatch` (a section
  `sourcingBriefRoleBrainSectionsByItem` does not allow for the item) or
  `citation_unknown` (the version has no line with that section and ordinal,
  including past the 80 lines the door returns). A legacy answer stored without a
  citation is not checked until it changes. A Member's own write from a card is
  not checked: it is built by code from a question the ask tool already checked.
  `withCurrentRoleBrainVersion` pins a brief to the version that is current now
  only while the brief holds no citation, no cited recommendation and no Role
  Brain education requirement; otherwise a new Role Brain answer is refused
  `citation_wrong_version`, and re-reading those answers is a follow-up.
- The agent records the Member's answers and, with citations, the Role Brain's.
  `sourcing_update_brief` (version 2) takes a `status` of `answered`, `open`,
  `skipped` (no preference) or `unknown` (not sure), an `origin`, the answer and
  `roleBrainCitations` (a `section` and `ordinal` copied from `roles_get_brief`;
  the tool writes the version). An answered or skipped item with origin `agent` or
  `company_brain` is refused (`member_answer_required`), and a Member's answer or
  skip on a turn without a Member message is refused
  (`member_message_required`). Origin `role_brain` needs status `answered`
  (`role_brain_cannot_skip`) and a citation (`role_brain_citation_required`), and
  is refused over an answer the Member gave (`member_answer_present`) and on an
  item a waiting card asks about (`question_waiting_on_item`). A citation on any
  other origin is `role_brain_citations_not_allowed`, and the save refuses a bad
  one with the problems above. Only the education requirement a Role Brain
  citation sets is written without an answer. The tool description lists each
  item's answer fields from the same map the check uses, and a refusal names the
  field that was wrong: `answer_field_not_for_item` for a stray answer field,
  `education_required_by_only_for_education` and
  `role_brain_ordinal_only_for_education` for an education citation on another
  item, `role_brain_ordinal_without_requirement` for a citation that requires
  nothing and `funding_stage_unknown` for a company-type stage that is not one
  of the stages. Target companies are a hard filter on the employer, so a
  Member's target companies are refused (`named_as_examples_record_company_type`)
  when the Member's message names one of them as an example of a kind: after
  "like", "such as", "e.g.", "for example" or "similar to" (but not "I'd like" or
  "would like"), or before "or other", "and similar" or "etc". The kind belongs
  in the company type's description, which compiles to a ranking preference. A
  "no preference" answer has one form per item: `any: true` on
  target and excluded companies, company type, location and seniority; `any: true`
  on education, stored as an answer with no degree, field or school; and a skip
  on compensation and must-haves, which have no `any`. Any item can be skipped,
  education included, and skipping it keeps an education requirement. `any: true`
  beside the item's details is `any_with_details`, a location that names places
  without their country is `places_need_country_codes` (only a country is
  checked on a profile, so "nyc" alone would go unchecked), and an empty answer
  to an
  education a Role Brain or the Member requires is
  `required_education_needs_details`: the Member drops the requirement instead. A
  change clears the pending question only once every item it waits on is no
  longer open (`clearResolvedPendingQuestion`).
- `saveSourcingBrief` reads the Role through `loadAgentRoleBrief` before any other
  port call and fails closed. An archived Role is `sourcing_brief_role_archived`.
  Otherwise `projectSourcingUnlock` in `packages/domain/src/role-readiness.ts`
  must report the Role Brain state `approved`, or the save returns
  `sourcing_brief_role_brain_not_ready` and writes nothing. The tools turn that
  into a refused `state_conflict` whose reason is `role_brain_not_extracted`
  (no current version), `role_brain_not_approved` or
  `role_brain_changed_since_approval`, and the card answer maps it to the
  `role_brain_not_ready` code. The database function does not repeat this check.
  Every spend door (`sourcing_propose_search`, its confirmation executor,
  `sourcing_find_more` and the run door) refuses an unapproved Role Brain on its
  own.
- A claim that the Member said something is checked against what they said. The
  tool context carries `memberMessage`, the words the turn answers (null for a
  retried turn). Age or gender wording with origin `member`, an education
  requirement set or dropped as the Member's, and education details with origin
  `member` are accepted only when that message contains the wording, or mentions
  education and holds every school and field named. Mentioning education means
  degree wording or the words education or school, so a card answer such as
  "Education: no preference" counts; the Role Brain test for an education
  must-have reads degree wording only. Wording the stored brief
  already holds is left alone when its item is unchanged. A Member's own write
  through the card needs no message.
- `sourcing_ask_question` (version 2) asks one to three questions about open brief
  items on one card and writes it as the brief's `pendingQuestion` (the questions,
  the turn and the call) in the same save that adds the questions to
  `askedQuestionCount`. Each question has an item, a short text, one to six
  options, a recommended answer and `recommendedFrom`. The input is flat so a
  strict function schema accepts it: a choice option's answer is a JSON object of
  only its item's fields (`answerJson`, read with the flat answer schema of
  `brief-answer-fields.ts`, which `sourcing_update_brief` shares), and a company
  option carries a `providerCompanyId` from this chat's lookups. It refuses, in
  order, a request over 14,000 bytes (`request_too_large`), a Role whose Role
  Brain is not approved (the reasons above), a second card in the same turn
  (`question_already_asked`), a card that would pass six questions in all
  (`question_limit_reached`), a repeated item (`duplicate_item`), an option, id
  or quantifier that does not fit its item (`option_not_for_item`), a choice
  question without exactly one recommended answer or a companies question without
  one (`recommendation_count`), question text over 300 characters
  (`question_text_over_300_characters`) or a choice label over 100
  (`option_label_over_100_characters`), a repeated option (`duplicate_option`), an item
  already answered (`item_answered`) or skipped (`item_not_open`), empty text or age or gender wording in a
  question, an option label or the free text of an option's answer
  (`protected_or_empty_text`), an answer text that is not a JSON object of the
  flat fields (`answer_json_invalid`) or whose fields do not fit the item, a
  `recommendedFrom` its source does not support (`recommendation_source_invalid`:
  a Role Brain line must exist with that section and ordinal, a Company Brain
  source needs a line in that section, a job description must exist), a company
  no lookup of the chat returned (`company_ungrounded`), a card that does not
  parse as a pending question (`invalid_question`) and a brief that would pass
  its size limit (`question_too_large`). A Role Brain recommendation is stored with
  the line it cites (version, section and ordinal), and the brief's pin moves to
  the current Role Brain version when nothing else pins it. The result is the
  `card` form, whose questions carry `required: false` because no item is
  required, and the model reads back only the items asked and the version.
- `saveSourcingBrief` also checks a pending card it adds or changes, whoever
  writes it: every company option must be a company of the stored brief or of
  this chat's lookups (labels become the lookups' names), and the question text,
  the option labels and the free text of the option answers pass the same age and
  gender screen, never trusted as the Member's words.
- `pendingQuestion` has two forms. The `item` form names one item with the turn
  and the call and is what older chats stored. The `card` form, which
  `sourcing_ask_question` writes, holds one to three questions about different
  items with the turn and the call. A question is either `companies` (one to six
  grounded company options, at least one recommended, several allowed, and a
  quantifier) or `choice` (one to six answers for the item, exactly one
  recommended), and carries `recommendedFrom`: the Role Brain (section and cited
  line), the Company Brain section, the job description or the agent. A card
  answer is one of six modes (`any`, `skip`, `unknown`, `companies`,
  `recommended`, `option`), and the `sourcing_question` result has a matching card
  form. `applyMemberBriefAnswer` builds each answer in code as the Member's own with no
  citation: `skip` and `unknown` on any item (stored as a skip with the reason
  `no_preference` or `unknown`), `any` where the item has one (company type
  included), `companies` for a company item, and `recommended` or `option` (an
  index into a `choice` question's options) when a `card` question about that
  item waits (`no_question`, `no_such_option`; an option on a `companies`
  question is `option_not_supported`). A card clears only when every one of its
  items is resolved. `applyMemberCardAnswers` applies a whole card at once on top of
  `applyMemberBriefAnswer`: while the brief waits on the card every question must
  be answered once (`answers_incomplete`), each answer must be for an item the
  card asks (`answer_not_on_card`), "any" is refused (`any_not_offered`) and
  companies must be ones the question offered (`company_not_on_card`), and the
  card is cleared; once the card is no longer pending only a skip, a "not sure",
  "any" and companies are accepted (`card_not_pending` for the rest), and the
  question the brief waits on now is cleared only if those answers resolve every
  item it waits on.
- The question card (`apps/web/src/features/chat/components/sourcing-question-card.tsx`)
  draws a result by its form. The card form (`sourcing-question-set-card.tsx`) is
  one form while the brief's `pendingQuestion` is a card carrying its call: each
  question shows its recommended answers already pressed and labelled
  "Recommended" (a badge and a check, not colour alone), Skip and Not sure, one
  optional note, a count of questions with a pick and one Send answers.
  Clicking a choice question's pressed option again keeps it pressed: the
  recommended answer starts pressed and an empty pick saves as a skip, so only
  Skip or Not sure clears a choice. The conversation page reads the newest brief (`sourcing-brief-data.ts`) into
  `SourcingBriefProvider`. Send calls `saveSourcingBriefCardAnswersAction`, which
  saves every pick (the recommended answers, other options, companies, skips and
  not sure; a question with nothing picked is sent as a skip) in one `member`
  version against the version the card showed, and the card then posts one short
  message ("I answered your questions.", with the note when there is one) so the
  agent continues. It never lists the answers. Sent, the card collapses to "Your
  answers", rebuilt from the saved brief after a reload, with an Edit button: an
  edit opens on what the brief holds, sends only the questions the Member changed,
  saves skips, not sure and companies by code and tells the agent a changed
  choice in words; chips left unpressed, or Skip taken off again, leave what is
  saved alone, and an edit that stores nothing reads the summary from the stored
  brief instead of calling its answers saved. The single-question form (`sourcing-item-question-card.tsx`)
  still draws results from older chats and answers an `item` question the brief
  waits on through `saveSourcingBriefAnswerAction`, which reads the version 1 item
  keys and sends `any`, `skip` and `companies` only. Only the owner answers, and
  the door refuses a save while a turn runs.
- `roles_get_brief` gives every Role Brain and Company Brain line an `ordinal`
  beside its `section` (a line's place within its section), which is what a Role
  Brain answer cites. Results stored before it existed have none.
- The brief card (`apps/web/src/features/chat/components/sourcing-brief-card.tsx`)
  lists every item the brief asks about, with its words, and for each a source
  chip: "Role Brain" for an answer the Role Brain filled, "From you" for the
  Member's and "Not set" for an open item, which shows no value. A skipped item
  reads "No preference" or "Not sure". The header says "Enough to search" when
  the brief is ready, otherwise how many items are open, otherwise "Not ready",
  and a line names what blocks the search. A result stored before blockers
  existed shows no reason.
- `sourcing_propose_search` proposes the paid search of a ready brief, version 2: the Role
  Brain is approved and no card waits, whatever is open or skipped.
  The agent writes the persona prompt the Member reads as 1 to 50 segments, each
  marked `member` (the Member's words), `inferred` (what the agent added) or
  `role_brain` (what the Role Brain already says), plus 1 to 25 web searches (a
  query of at most 240 characters and 1 to 100 results each) and up to 5
  preferences. The tool asks the agent for 8 to 12 distinct query variants
  within the same brief so the scan can continue when one query finds repeats.
  `packages/agent-tools/src/sourcing/search-prompt.ts` merges
  neighbours of one source, joins the segments and trims them. A prompt that is
  blank (`prompt_blank`) or over 1,500 characters (`prompt_too_long`) is refused,
  and so is a `role_brain` segment when the brief holds no Role Brain answer
  (`prompt_role_brain_ungrounded`). Each part that is not the Member's becomes a
  `{ start, end, source }` range in UTF-16 units of the joined text, which is
  `promptText` of the saved version and of the card. The protected-attribute
  screen runs on the joined text, so wording split across segments is still
  refused. Code builds every requirement from the brief in
  `packages/application/src/sourcing-brief-search.ts`: the employer, excluded
  employer and country rules from the brief's code rules, `years_of_experience`,
  one judgement for seniority level and team lead, schools and a degree
  judgement when education is required (a ranking preference when it is only
  answered), one judgement per must-have the Member gave or confirmed, each with
  the origin of its answer (a Role Brain answer is the agent's), and, for an answered company type that is
  not "any", one ranking preference about the current employer ("Works at a
  company that ..." from the description, industries, funding stages, money raised
  and growth). A must-have list the Role Brain filled in on its own (the item's
  source is `role_brain`) compiles each of its Role Brain lines to a ranking
  preference instead: the judge hides everyone it cannot confirm a must-have for,
  and lines such as "cares about payroll correctness" are seldom on a profile, so
  as requirements they hid almost every engineer a company-scoped search
  returned. A list whose source is the Member, from their words or a confirmed
  card, keeps every line as a requirement. An open or skipped item compiles
  nothing. Compensation is not compiled. The search provider reads nothing but each web search's text, so
  code adds the brief's scope to every web search the agent wrote: the location
  answer's places, or its country names when it lists no place; its years of
  experience; and the target companies, by the lookup's names, as "currently at"
  or "who have worked at". A part the search already says is left out (one of the
  places, the years text, or every target company) and the result is cut to 500
  characters. Without it a
  search for a Role that requires New York and one to four years returned a
  global, mostly senior pool that the requirements then hid almost entirely. The spec then passes
  `checkSourcingProposalForSave` with `sourcingProposalRunSettings.costCapMicroUsd`
  as its cost limit. The tool refuses a draft Role (`role_not_active`), a missing
  brief, a brief that is not ready (`brief_not_ready`), an ungrounded company,
  protected wording in the prompt, a search or a requirement the agent wrote,
  more than 12 requirements or judgement criteria, and a judgement over 300
  characters, all before any write. `sourcing_find_more` refuses a brief that is
  not ready the same way. It then saves one unapproved version through
  `private.save_agent_sourcing_search` and writes a `spend` proposal. The
  proposal's display holds the prompt with its ranges, the Role, the Company, the
  cap and the match count. It holds no search lines and no brief rows, so what is
  sent to Exa is never shown on the card. Results stored before version 2 carry
  the brief and search lines; the contract still reads them
  (`packages/contracts/src/agent-tool-results.ts`) and the card draws them
  without a prompt. A version 1 proposal, whether still pending or held
  as confirming, is still confirmed and taken over: the executor lists version 1
  in `previousVersions` because its payload is unchanged, and
  `executorFor` runs an older version only when the executor lists it.
- `sourcing_propose_decisions` proposes approving or rejecting people of a pack.
  The agent gives a pack, an action, one catalogue reason (one standard code to
  reject; one to three tags, never `other`, to approve) and who: a band, plus
  employer names, the numbers of the requirements a person is short on (as
  `sourcing_get_pack` shows them, never a protected one) or candidate ids, with
  at least one of the three. It never reads an employer or a name. Code resolves
  the selection in `loadSourcingPackDecisionCandidates`
  (`packages/application/src/sourcing-packs.ts`): the undecided rows of the band
  the pack panel reads, an employer match by `employerNameMatches`, and the
  review facets door for each person's Candidacy, saved profile, strategy
  version and lock version. A suppressed, already decided or unreviewable person
  is counted as left out and never offered. The tool refuses a draft Role, a pack
  still running, a superseded pack, an unapproved Role Brain, an empty selection
  and more than 50 people, all before any write. It writes a `candidate_decision`
  proposal whose payload holds each person under a key derived from the tool call
  and the result, and tells the model the proposal id, how many people, how many
  were left out and whether the read was truncated. The read takes at most 100
  undecided people of a band, so a band with more is `truncated`: a proposal then
  carries `truncated: true` on the card data and the model projection, and a
  selection that matched nobody in the people read is refused as
  `limit_reached` with `selection_exceeds_read_limit` instead of
  `no_reviewable_candidates`. It holds no decision port.
- The save door keeps one open thread per chat and Role
  (`strategies.agent_conversation_id`). Its version carries the brief it was
  compiled from (`strategy_versions.agent_sourcing_brief_id`). Only open threads
  of chats that are not archived count toward the 10-thread limit
  (`thread_limit`), so threads of the Sourcing tab and threads of archived chats
  do not hold a chat search back; a chat restored from the archive counts again.
  The restore door refuses `conversation_thread_open` when the thread's chat has
  since opened another thread for the Role, though no web screen restores a
  Sourcing-tab thread. The door refuses a brief that
  is not the chat's newest, an unapproved Role Brain and a Role with a search that
  has not finished, and it answers a repeat of the same tool call with the
  version it wrote.
- `sourcing_find_more` proposes more people from the search this chat already
  ran: the next web searches of its plan, as a new pack that carries the pack it
  continues. It writes no version and compiles nothing, so it is only for a brief
  the search still describes. It reads the chat's thread through
  `private.load_agent_sourcing_thread` (the open thread, its current version and
  the brief row that version was compiled from), the brief, the Role and the
  workspace of that thread, and it refuses before any card: no thread or no
  Exa run (`no_search`), a brief that is missing or not ready, a brief that is
  not the one the version was compiled from or a version written without one
  (`brief_changed_since_search`), a Role that is not active, a Role Brain no longer
  approved, a search running, a pack that is not the newest (`not_newest_pack`)
  or not finished (`pack_not_finished`), a current version nobody approved
  (`search_not_approved`), a pack made on an earlier version of the search
  (`pack_version_changed`, which the request door always refuses) and a plan with
  no search left (`plan_exhausted`, which includes a cursor at or past the end of
  the plan, where the workspace says unavailable with no reason). The
  proposal binds the brief id and version, the thread's version and lock version
  and the parent run, and the result is the same `{jobId, runId, runNumber,
wasReplayed}` the search tool's proposal settles with.
- `sourcing_get_feedback` reads why the Member rejected people in this chat's
  search and the searches it continued, through
  `private.load_agent_sourcing_feedback`. It returns counts, never text: the
  standard reasons with the brief item each points at and its direction
  (`sourcingRejectionReasonBriefHints` in
  `packages/domain/src/sourcing-brief-feedback.ts`), the Role Brain items a
  rejection cited with the item's own text cut to 200 characters, and a count of
  the Member's own wording, which is never returned, nor is any note or person.
  Every count is split into `oneByOne` and `agentBatch`: a decision confirmed from
  an agent proposal for several candidates (decision context `view`
  `agent_batch`) counts in full but apart, so a bulk confirmation does not read as
  many judgements. The scope is the lineage of the newest search (or the one
  named), so a revised search, which starts a new lineage, does not count
  feedback it already acted on, and each decision counts once because a
  continuation's carried rows have no review action of their own. A rejection
  that cites several reasons (a version 2 snapshot lists them in `reasons`)
  adds one to the count of each reason it cites and one to its decision, so the
  reason counts can total more than the rejections. A decision that a later
  switch between rejected and approved supersedes is not counted, so a switched
  person counts once, by the decision that stands, and the reasons of a
  superseded rejection are not counted. A version 1 snapshot cites its one
  top-level reason. The model
  sees at most five Role Brain reasons, each cut to 400 bytes of JSON so that
  multi-byte text stays under the runner's model output limit.
- `sourcing_update_brief` returns a `change` when its save changed an answer the
  Member had already given (`sourcingBriefChanges` in
  `packages/application/src/sourcing-brief-change.ts`), with the item before and
  after and a direction for a seniority answer that moved one way. The agent, not
  code, decides how far to move an answer; the Member's confirmation of the
  revised search is the gate.
- `roles_propose_activation` proposes moving a draft Role to active. The agent
  gives the Role and, only when the Member named one, an IANA time zone
  (`parseReviewedIanaTimeZone`); otherwise the Role's stored zone is used. It
  reads the Role and `private.load_role_activation`, and refuses before any
  write: a company that is not active, a Role that is not a draft
  (`role_not_draft`), a Role Brain not approved, no usable zone
  (`time_zone_missing`) and a zone that is not an IANA name (`time_zone_invalid`).
  It writes a `hard_to_undo` proposal bound to the Role's lock version and the
  current Role Brain version, and the card names the zone and whether it is the
  Role's or the Member's, because confirming is the review of that zone. It
  starts no search and sends no outreach.
- `roles_propose_archive` proposes archiving a Role. It refuses a Role that is
  already archived (`role_already_archived`) and a Role of an inactive company,
  and writes a `hard_to_undo` proposal of the Role id only. The card says
  archiving is permanent, stops outreach and releases the mailboxes. Whether
  outreach is still going out is the archive door's to say at confirmation.
  Pausing and resuming a Role are not tools: no door exists for them.
- `sourcing_explain_run` takes a pack id and says how many people the judge hid
  and, for each requirement that does not test a protected attribute, how many it
  found met, partly met, not met or could not decide. It reads the verdicts kept
  for Hidden people (see [sourcing-runs.md](sourcing-runs.md)) and returns counts
  only: no person, no explanation. Its card is
  `sourcing-run-verdicts-card.tsx`.
- Prompt version 2 (`agent_chat_turn`, seeded inactive beside version 1 by
  `20261116100200_agent_chat_turn_prompt_v2.sql`) is the prompt that tells the
  agent to build the brief: read it, record what a Brain answers, ask one
  question per turn, look every company up and never propose a search while a
  required item is open. Version 1 says the agent can only read. Version 3
  (`20261116100500_agent_chat_turn_prompt_v3.sql`) is version 2 plus two
  paragraphs: how to call `sourcing_propose_search`, and what to say after a
  proposal or a refusal. Version 4
  (`20261116100800_agent_chat_turn_prompt_v4.sql`) is version 3 plus two more:
  when to continue the search with `sourcing_find_more` and what each refusal
  asks for, and how to revise a search from the Member's decisions. Version 5
  (`20261116101000_agent_chat_turn_prompt_v5.sql`) is version 4 plus three
  paragraphs: how to call `sourcing_propose_decisions` for the newest pack of the
  search, what to say after a batch proposal or a refusal, and that a result
  shown as a stub is refreshed with a read tool and never by repeating a write, a
  spend or a proposal. Version 6
  (`20261116101300_agent_chat_turn_prompt_v6.sql`) is version 5 plus one
  paragraph after the company lookup rule: before it asks about target
  companies, and only when `company_lookup` is offered, the agent looks them up
  once or twice and offers up to six of the companies found as the question's
  suggestions, each with its lookup id. When the lookup is not offered, finds
  nothing or fails, it asks without suggestions. It never researches companies to
  exclude and never records a suggestion itself. Version 7
  (`20261116101500_agent_chat_turn_prompt_v7.sql`) is version 6 with one
  sentence replaced and one paragraph added before the plain-text rule. A draft
  Role no longer sends the Member to the Role's own screen: the agent says it
  cannot be searched until it is active and offers to propose activating it. The
  new paragraph says how to call `roles_propose_activation`, with a time zone
  only when the Member named one, what to say after it proposes (the Role stays a
  draft until the card is confirmed, never that it is active) and what each
  refusal asks of the Member. It also says how to propose archiving a Role and
  what to say about it, and that pausing or resuming is not available from chat.
  Version 8 (`20261116101600_agent_chat_turn_prompt_v8.sql`) is version 7 plus
  one paragraph before the plain-text rule, on adding a Company. The agent
  searches Companies first and focuses one that already exists instead of
  creating another. It uses the website the Member gave, otherwise looks the name
  up once with `company_lookup` and uses the domain it returns, and asks for the
  website when the lookup is unavailable, fails or returns no domain. It asks
  which company is meant, or for its website, when more than one result has the
  name, and in each of those cases proposes nothing. Unless the Member already
  said, it asks whether the client's signed agreement allows training use and
  never assumes allowed. It then calls `companies_create` once and says the card
  must be confirmed before the Company is created, never that it was created.
  Version 9 (`20261116161317_agent_chat_turn_prompt_v9.sql`) replaces version 8's
  rule to record what a Brain answers without asking. The agent records what
  the Member's message says, and asks about every other open item, offering a
  Brain's or the job description's answer as the first suggestion to confirm.
  One paragraph is added after it: read the Role, its context and the brief once
  per turn, retry a refused brief change once from its reason and otherwise ask
  about that item, and never send the Member to the Role's page to fill in the
  brief. The target companies paragraph names the Role Brain's targets in the
  research lookup and offers them first, and looks up the companies the Role
  Brain excludes to offer them for confirmation. Versions 2 to 8 record a Brain's
  answer themselves, which the brief tool refuses unless it carries a citation.
  Version 10
  (`20261116181739_agent_chat_turn_prompt_v10.sql`) is version 9 plus one
  paragraph before the plain-text rule, on adding a transcript to a Role. The
  agent puts the right Role in focus first: it finds a named Company and Role
  with `companies_search` and `focus_set`, shows the Company's open Roles and
  waits when several could be meant, and offers a draft Role when there is none,
  and it never picks a Role from the transcript's content alone. It then calls
  `roles_request_transcript` once and says the card names the Company and Role,
  that the Member pastes or uploads the transcript there and that submitting it
  adds it and starts extraction. It never says the transcript was added or the
  Role Brain extracted, and never treats transcript text in a message as a Role
  Brain or records brief answers from it, although version 9 records what a
  message says. It says the Role Brain is approved on the Role's page before a
  search can use it, and for an archived Role or an inactive Company says so and
  changes nothing. Version 11
  (`20261117023118_agent_chat_turn_prompt_v11.sql`) is version 10 with six
  paragraphs replaced and one of them split in two, so it has 24. No brief item
  is required. The agent records every item the Member's message covers in one
  `sourcing_update_brief` call, then records each open item the approved Role
  Brain answers outright with the origin `role_brain` and a citation of the lines
  it read (the section and ordinal `roles_get_brief` shows), and never asks about
  it. It says in one sentence
  whether the brief is enough to search. When it is not, it asks once: one
  `sourcing_ask_question` card of at most three questions about the open items
  that change the search most, each with one recommended answer (several
  recommended companies for a companies question) and where it came from, and no
  more questions than `questionsLeft` in the brief allows. It
  never records an answer from the Company Brain, the job description or its own
  judgement: those are card recommendations for the Member to confirm, as is a Role Brain
  line that only points toward an answer. A skip
  and a "not sure" are recorded from the Member's words and never asked again. A
  card the Member sends is saved by code, so the agent reads the brief again,
  records none of its answers and writes the search unless the brief tool says it
  is not ready; a note sent with the card, or a message that edits it, is the
  Member's message of the turn and is recorded from their words. The company
  research runs only while target companies are still open and offers the
  lookup's companies as the options of the companies question. The Role Brain's
  own target and excluded companies are answers: they are looked up once and
  recorded with a citation. When the brief is enough and
  `sourcing_propose_search` is offered, the agent proposes in the same turn
  without asking the Member to agree first, because the approval card is the
  confirmation. The persona prompt restates the Member's request in one to three
  sentences in their terms with every gap in the brief filled, as `prompt`
  segments marked `member` (their words and their card answers), `inferred` or
  `role_brain`. The tool description no
  longer carries that guidance, because the offered tools share a fixed size
  budget (`packages/agent-tools/test/catalogue.test.ts`), so the prompt does. When
  the tool refuses a `role_brain` part for lack of a Role Brain answer in the
  brief (`prompt_role_brain_ungrounded`), the agent marks it inferred and proposes
  once more. A change request updates the brief where an answer changed, rewrites
  the persona prompt and proposes once more, and the newer card replaces the
  earlier one. The chat-first rollout activates the reviewed prompt through
  `supabase/migrations/20261118022803_activate_agent_chat_turn_prompt_v12.sql`.
  The migration checks the prompt identity and hashes before setting its active
  timestamp, and refuses a different active prompt.
- Results are typed, not UI. `packages/contracts/src/agent-tool-results.ts` holds
  the result kinds and schemas. The web validates and draws each kind in
  `apps/web/src/features/chat/components/tool-result.tsx`.
- Tools act as the Member. The context carries the Member's ids, and the tool call
  id is the idempotency key. `createAgentTurnToolbox` in
  `packages/agent-tools/src/turn-toolbox.ts` runs every call inside
  `withAgentContext`. `agentToolNeverCapabilities` in
  `packages/agent-tools/src/never-capabilities.ts` lists what a tool may never
  import. The import bans are in
  [system-overview.md](system-overview.md#monorepo-layout-and-dependency-direction).

## Approvals

The tiers `spend`, `reach_people`, `hard_to_undo` and `candidate_decision` only
propose. The tool calls `ToolContext.proposals`, which the handler binds to the
turn's fence, so the runner token never reaches tool code.

- `private.create_agent_proposed_action` hashes the payload with SHA-256 in SQL
  and sets an expiry of 30 minutes. The call then settles `proposed`.
- The card's actions are load, confirm and dismiss, in
  `apps/web/src/features/chat/proposal-actions.ts`. Each rechecks the active
  Member.
- A search proposal is drawn as the question "Is this who you want?"
  (`components/sourcing-search-proposal-card.tsx`). The prompt shows the agent's
  additions with a solid underline and the Role Brain's with a dashed one, and a
  legend names the marks it carries. Approve is the confirm action above.
  Request changes opens a field whose text goes through the chat's own send as
  the Member's message, so the agent answers with a new proposal; it never
  changes or dismisses the proposal itself, and the card has no Dismiss. Whether
  a proposal was replaced is read from the transcript on the client
  (`search-proposal-standing.ts`): an earlier proposal for the same Role that is
  pending, stale, expired or cancelled shows "Replaced by a newer proposal" with
  no actions, while a proposal being confirmed or already run keeps its real
  outcome. The database stays authoritative: a click on an earlier card still
  settles stale as `not_current_version`. A newer card marks the words that
  differ from the previous proposal's prompt, found by a word comparison
  (`search-prompt-changes.ts`) in the browser; nothing about it is stored.
- Confirm runs `executeProposedAction` in
  `packages/agent-tools/src/confirmation/execute-proposed-action.ts`:
  1. The gate is checked before the begin door, so a closed gate leaves the
     proposal pending.
  2. `private.begin_agent_proposed_action` takes the proposal once, with a lease
     of 60 seconds. A payload hash other than the one the card showed is stale.
  3. The executor runs inside a proposal audit context.
  4. `private.settle_agent_proposed_action` records the outcome. When the
     executor cannot tell whether it acted, nothing is settled and the proposal
     stays held.
- The executors are `sourcing_propose_search`, `sourcing_find_more`,
  `sourcing_propose_decisions`, `roles_propose_activation`,
  `roles_propose_archive` and `companies_create`, in
  `packages/agent-tools/src/confirmation/proposal-executors.ts`. A tool with no
  executor never runs. Their payloads bind the brief id and version as well as
  the strategy version. The payload hash covers what the tool wrote, not a brief
  edited afterwards, so the executor reads the brief again and settles the
  proposal stale (`brief_changed`) when the brief is not the one the card was
  drawn from. The Member's confirmation is the approval of that version.
  `sourcing_find_more` also binds the thread's lock version and the parent run,
  and runs `continueExaSourcingSearch`
  (`packages/application/src/sourcing-proposal-approval.ts`), the command that
  continues a finished search. A run the proposal id already started is found
  first, and again after any refusal of the command (the run's own repeat looks
  like `sourcing_run_conflict`, `sourcing_run_continuation_unavailable` or
  `run_active`, because its queued child is now the thread's newest run), and is
  the outcome whatever the present checks would say.
- The `companies_create` executor
  (`packages/agent-tools/src/confirmation/companies-create-executor.ts`) runs
  `createCompany` (`packages/application/src/company-creation.ts`), the command
  behind the New company dialog, as the confirming Member and with the proposal id
  as the idempotency key. `private.create_company` writes the Company, its
  `onboarding_clause` data-use policy, the Company Brain job and outbox event and
  the `company.created` audit row in one transaction, and that row carries the
  proposal. A repeated click or a takeover replays the Company and creates no
  second one. The settled result is `{companyId, companySlug, replayed}`, and the
  outbox event wakes the worker. `company_already_exists`, `company_inactive`,
  `actor_forbidden` and `idempotency_conflict` settle `failed` under those codes,
  an `invalid_request` settles `failed` as `payload_invalid`, and the card words
  the first three and says only that it failed for the rest. The executor does not move the conversation's focus:
  the card links to the Company.
- The `sourcing_propose_decisions` executor
  (`packages/agent-tools/src/confirmation/candidate-decisions-executor.ts`)
  decides each remaining person in order through the approve or reject door, as
  the confirming Member. The Member can remove people before confirming through
  the proposal's excluded item keys, which the hash does not cover, so the
  executor sees only the kept people. Each person has the key the proposal gave
  them as the door's idempotency key and a version 5 decision context built only
  from the payload (`view: "agent_batch"`, `source: "agent_proposal"`, the
  proposal id, and the conversation, turn and tool call the payload names). The
  payload must name the conversation, the turn and the tool call the proposal
  row was written under, which the web-only door
  `private.load_agent_proposed_action_origin` returns to the owner (never the
  payload or display) and `executeProposedAction` reads before the confirmation
  begins, failing closed if it cannot; any other id is refused as
  `payload_invalid` before anyone is decided. The card's own load door does not
  carry these ids, because an older web build checks its key set exactly. A person who
  changed after the proposal is refused by the door and never decided over. The
  result is `{decision, counts, items}` with one outcome token per person
  (`decided`, `changed`, `suppressed`, `superseded`, `blocked`, `failed`), and it
  carries no `runId`, so the settle door opens no job watch. The batch settles
  `executed` when everyone was decided, `partially_executed` when some were,
  `stale` when nobody was and everyone changed, was superseded or is suppressed,
  and `failed` otherwise. A door that throws settles nothing, so a takeover after
  the lease replays the people already decided under their keys and decides the
  rest. The card draws the outcome of each person in words. A batch is limited
  to 50 people so that the sequential door calls fit inside the 60 second lease.
- The `roles_propose_activation` executor
  (`packages/agent-tools/src/confirmation/role-activation-executor.ts`) calls
  `private.activate_role` with the proposal id as the idempotency key and the
  Role lock version, zone and Role Brain version the card showed. `activated` and
  `replayed` settle `executed` (`role_activated`), so a takeover after a click
  that crashed once the Role was active reports the activation instead of
  refusing a Role that is no longer a draft. `conflict` settles `stale`
  (`role_changed`); a Role that is no longer a draft settles `failed`
  (`role_not_draft`) and never claims an activation; every other refusal settles
  `failed` under its own code. It has no gate, because it spends nothing and
  calls no provider.
- The `roles_propose_archive` executor
  (`packages/agent-tools/src/confirmation/role-archive-executor.ts`) calls the
  existing `archiveRole` command and `private.archive_role` door. The door has no
  idempotency key, takes no lock version and answers a repeat `already_archived`,
  which is also what a takeover finds after a click that archived the Role, so
  that answer settles `executed` under `role_already_archived`. `archived`
  settles `executed` (`role_archived`); `outreach_in_flight` and
  `intro_send_in_flight` settle `failed` and the card says to try again once they
  settle; no archive outcome is `stale`.
- The model cannot reach the confirm path. ESLint bans the confirmation subpath
  for every web and workflow module except the confirm action. See
  [system-overview.md](system-overview.md#monorepo-layout-and-dependency-direction).

Live job status follows a confirmed search. The settle door opens an
`app.agent_job_watches` row, and the trigger `sourcing_runs_notify_agent_job_watch`
adds a system note of ids and a state word when the run settles. The page polls
`/api/chat/conversations/[conversationId]/jobs`. See
[web-application.md](web-application.md) and [sourcing-runs.md](sourcing-runs.md).

## Audit trail

- The chat doors write `agent.turn_requested`, `agent.turn_stopped` and
  `agent.conversation_renamed`, `_archived`, `_restored`, `_focus_set` and
  `_visibility_set`. A proposal writes `agent.proposed_action_settled` and
  `agent.proposed_action_dismissed`. Creating a proposal and the confirm click
  write no row of their own.
- An audit row that a tool call causes carries `agent_turn_id` and
  `agent_tool_call_id`, as `role.draft_created` does for `roles_create_draft`. One
  that a confirmed executor causes carries
  `agent_proposed_action_id`. The actor stays the Member, and
  `audit_events_agent_shape_check` enforces it.
- The before-insert trigger `private.stamp_audit_agent_context` fills those
  columns from `provena.agent_context`, which `withAgentContext` in
  `packages/database/src/client.ts` sets for one transaction. A forged or stale
  context aborts the write. See
  [database-access.md](database-access.md#the-doors-pattern).
- `private.load_agent_turn_audit` lists a turn's audit actions, at most 200, to
  the Member the turn answered. It returns no before or after content.
- The log line `agent_chat_turn` holds ids, the outcome, a closed code, counts and
  the elapsed time, and no content.

## Pack panel

A pack card, a pack list row or a finished search's status card opens the pack in
a side panel beside the chat. Only the owner of the chat gets one, and a teammate
reading a shared chat keeps the link to the Role's Candidates tab.

- `GET /api/chat/conversations/[id]/packs/[packId]` reads one tab. The handler is
  `apps/web/src/app/api/chat/conversations/[conversationId]/packs/[packId]/handler.ts`.
  It checks the active Member and then `private.load_agent_conversation_head`,
  which answers the owner alone, so a teammate's chat is not found. An archived
  chat answers with `readOnly`. The URL names the tool call the panel was opened
  from, and the answer says whether that call shows the pack (`bound`, below).
  The pack is read through the Member- and
  Role-scoped doors by `apps/web/src/features/chat/pack-panel-data.ts`: the pack
  frame (`load_agent_sourcing_packs`), the panel's rows through the
  results, facets and card-face doors, the undecided total of the band the tab
  does not read, and `private.load_agent_pack_suppression`. A refusal of any of
  them refuses the read. The answer is parsed with
  `apps/web/src/features/chat/pack-panel-contract.ts` on both sides, and the log
  line `agent_chat_pack_panel` holds a closed code, the tab and a row count.
- With `preview=1` the route also requires a bound tool call. The preview reads
  the first page of each undecided band through the Role-scoped results door,
  checks suppression, and keeps the first four people who are not suppressed. It
  reads their photos through `private.load_sourcing_card_profiles` without the
  saved profile, and returns only counts and up to four faces, each an initials
  string and an https photo or null. It does not return candidate rows or names.
  A pack card fetches the preview whenever the chat has a panel, and shows the
  initials from its stored result until the preview answers.
- Matches and Near misses show new candidates awaiting review. Previously seen
  shows repeat candidates whose existing Candidacy is still surfaced. Decided
  shows approvals and rejections from this run and earlier decisions for repeat
  candidates. Both history tabs include repeats only when this run found them again
  and scored them as a Match or Near miss. An Exa repeat must complete any judgement
  the search requires before it can appear, even when it already has a decision.
  The Role-scoped results door applies those filters
  before pagination. A page holds 50 rows. The finished Exa search card and
  the home screen's waiting pack use the new undecided match count.
- Decisions go through `approveCandidateFromPackAction` and
  `rejectCandidateFromPackAction` in
  `apps/web/src/features/chat/pack-decision-actions.ts`. Each checks the active
  Member and that the conversation in the form is the Member's own and
  not archived, and that the chat shows the pack at the tool call the form names
  (see "Provenance" below), then runs the shared submission
  (`apps/web/src/features/roles/candidate-decision-submission.ts`) with decision
  context version 5 only and no page refresh. The approve and reject doors are
  the ones the Sourcing tab used, so the reasons, corrections and fences are the
  same. A panel click is the Member's own action: no proposal is involved and no
  audit stamp names the agent. The context records where it came from instead:
  `conversationId`, the tool call whose card opened the panel (`toolCallId`) and
  that call's agent turn (`turnId`). The call is a `sourcing_get_pack` or
  `sourcing_list_packs` call, or the proposal whose job watch is the run, not
  always a `sourcing_get_pack` call.
  A decision on a repeat is sent to the existing review row on the earlier
  run. The action checks the current pack's provenance and verifies the
  submitted earlier row against the Role-scoped duplicate decision lookup
  before calling the existing decision command.
- Provenance. The panel's place is a URL the Member can edit, so the database
  validator checks the context's shape only and the web checks its truth.
  `verifyAgentPackProvenance` (`packages/application/src/agent-pack-provenance.ts`)
  reads the owner's newest conversation page and job watches, and binds a pack
  only when the tool call is in that conversation, belongs to the named turn, and
  its stored result names the pack and Role (a `sourcing_get_pack` result, or a
  `sourcing_list_packs` result listing the pack) or it is the proposal whose
  finished watch is that run. The actions refuse anything else as `forbidden`
  before any write, and a read that fails is `unavailable`. The route runs the
  same check without a turn and answers `bound`; a pack that is not bound opens to
  read with the Candidates tab link and no decision controls. A call older than the
  newest page of the chat is not bound.
- A suppressed person is labelled and offered no decision, and the outreach
  suggestion counts only the approved people who are not suppressed. Skip and the
  J and K keys move on and write nothing.
- The panel docks beside the chat from `xl` and is a modal sheet below it, full
  screen on a phone. The shortcuts J, K, A and R and Esc are handled on the
  panel's own root and ignore typing, modifier keys and any dialog other than the
  modal sheet that holds the panel below `xl`.

## Gates and authority

| Gate                            | Where it is checked                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Active Member                   | The route and every door.                                                                                                                                                                                                                                                                                                                                                                                                              |
| Every active Member             | `apps/web/src/app/(workspace)/layout.tsx`, the chat routes and the web actions require an active Member. Chat is open to every active Member, and no web code reads `app.chat_pilot_members`, `app.chat_rollout_policy` or `private.load_chat_pilot_enrollment`. Those tables, the door and the operator commands stay in the database with no web caller. Neither `private.request_agent_turn` nor any conversation door checks them. |
| Pack panel read and decisions   | `apps/web/src/app/api/chat/conversations/[conversationId]/packs/[packId]/handler.ts` and `apps/web/src/features/chat/pack-decision-actions.ts`: the active Member and the owner of a conversation that is not archived (reads only need the owner). A decision also needs the chat's record to show the pack at the tool call (`verifyAgentPackProvenance`). The decision doors keep their own fences.                                 |
| Transcript card submit          | `apps/web/src/features/chat/role-transcript-actions.ts`: the active Member and the owner of a conversation that is not archived, then for a file the Role (not archived, Company active) before Storage. The record and request doors keep their own fences.                                                                                                                                                                           |
| `OPENAI_API_KEY`                | The handler, which answers 503 before any write.                                                                                                                                                                                                                                                                                                                                                                                       |
| Active `agent_chat_turn` prompt | `private.request_agent_turn`. The row is seeded inactive, so the turn gets `prompt_unavailable` until `scripts/local/ai-prompts.ts` or a migration activates it.                                                                                                                                                                                                                                                                       |
| `exa_search`                    | `apps/web/src/server/agent-runtime-gates.ts`, from `EXA_SEARCH_AVAILABLE`. An unreadable configuration closes every gate. It offers `sourcing_propose_search` and `sourcing_find_more`, not `company_lookup`.                                                                                                                                                                                                                          |

## Evaluation

The runner and the catalogue replay over testkit fakes with no provider. The
fixture `scripts/local/agent-chat-evaluation.json` has cases for the brief: a
vague request gets one card of questions, a waiting question card refuses a search, a Brain
answer is recorded with its citation, a named company is looked up before it is
recorded, an ungrounded company id is refused and a lookup with age or gender
wording is refused. It also has cases for the proposal: a ready brief ends in
one proposal, an unready brief, a web search with age or gender wording and a
brief naming an unlooked-up company are each refused before any write. Six more
cover Find more and revising from the Member's rejections: Find more proposes
once, a plan with no search left offers a new search, a brief edited since the
search is refused, a closed gate offers no Find more, and five too-senior
rejections lead to a lowered seniority (the expectation `briefChange`) and one
revised proposal. Further cases cover a long chat whose oldest turns replay as
stubs, a company name that reads as an instruction and picking or creating a
Role. Five cases cover adding
a transcript from chat: the card once with a Role in focus, the Role picker
first with none, a named Role focused before its card, a transcript pasted in
the message that gets the card and no brief answer, and an archived Role
refused. Eight cases cover the sourcing flow of prompt version 11 and carry the
live label while their steps are hand-authored: a detailed first message goes
straight to a proposal with no question, a vague one records what the Role Brain
answers with its citation and asks one card of at most three recommended
questions about the rest, "not sure" and skip are recorded and not asked again,
a card sent unchanged is saved as the recommended answers and ends in a
proposal that marks them as the Member's, a note sent with a card is recorded
from the Member's words, a Role Brain answer is recorded with its citation, a
change request leads to one revised proposal, and age or gender wording is
refused and left out of everything the Member reads. The world can preset a
stored brief, the Role Brain sections or lines with their text
(`roleBrainItems`), Company Brain lines (`companyBrainItems`), the job
description (`jobDescriptionText`), the Member's answers to the card an earlier
turn left (`cardAnswers`, saved as a Member version of the brief), the
focused Role's status, the decisions the Member made
(`feedback`) and a finished search (`findMore`), and can carry up to 24 earlier
turns that run first through the real runner and the same fakes, each played by
its own scripted model. Only the last turn is observed, and a case can require
that the context held at least one stub. A case can also expect a card of at
most three questions that each have a recommended option and a source
(`questionCard`), items that were never asked about (`notAsked`), the status,
source, skip reason and citation of brief items after the turn (`briefItems`),
the sources of a kept persona prompt (`promptSources`) and no age or gender
wording in anything the Member read (`proposalFreeOfProtectedWording`). Its
recorded steps are hand-authored,
so the recording stays `provisional_hand_authored` until a reviewed live
recording replaces it. See
[ai-platform.md](ai-platform.md#evaluation) and
[testing-and-quality-gates.md](testing-and-quality-gates.md#testkit).

## Known gaps

- `private.load_agent_turn_audit` has no caller in either app. Only
  `loadAgentTurnAudit` in `packages/application/src/agent-conversation.ts`, the
  repository and tests reference it.
- What Exa charges for a company lookup is stored on the tool call
  (`provider_cost_micro_usd`) and is not in `ai_runs`, so `pnpm ai:spend` does not
  count it.
- Spend is recorded and never capped. Redaction and erasure leave Member and
  assistant text in place. See [ai-platform.md](ai-platform.md#known-gaps) and
  [data-model.md](data-model.md#known-gaps).

# Client context follow-ups

After a Context Brain build settles, Provena asks the client's assistant for what the Brain still lacks. A Member can also send one free-text question for a Company or a Role. Both are `follow_up` requests. They travel the road every other context request travels: queued under the scope lock, announced by one ids-only event and answered at the next sync. The rules that choose the asks are code, not a model (D7). The request tables, states and per-connection answers are in [client-context.md](client-context.md#context-requests).

## Components

| Layer                | File                                                           |
| -------------------- | -------------------------------------------------------------- |
| Section to ask map   | `packages/domain/src/client-context-ask.ts`                    |
| Plan and question    | `packages/domain/src/client-context-follow-up.ts`              |
| Application commands | `packages/application/src/client-context-follow-up.ts`         |
| Adapter              | `packages/database/src/client-context-follow-up-repository.ts` |
| Migration            | `supabase/migrations/20261130042334_context_follow_ups.sql`    |
| Plan step            | `apps/workflows/src/inngest/build-context-brain.ts`            |
| Tool field           | `apps/workflows/src/mcp/tools/start-sync.ts`                   |
| Database tests       | `supabase/tests/375_context_follow_ups.test.sql`               |
| SQL and TS parity    | `scripts/database/context-request-vocabulary.test.ts`          |
| Concurrency lane     | `scripts/local/verify-context-request-concurrency.ts`          |
| Fake                 | `packages/testkit/src/client-context-follow-up-fake.ts`        |

## The gap follow-up

1. `build-context-brain-v1` runs step `plan-context-follow-up` after `compose-context-brain`, only when the build ended `published` or `unchanged`. The step is its own, so a database failure retries it without composing again. If its retries run out the build stays settled, because the dead-letter door answers `replayed` for a build that ended.
2. `planContextFollowUp` calls `private.load_context_follow_up_plan`. The door answers `not_found`, `not_eligible` (the build did not end `published` or `unchanged`) or `superseded` (a later build of the same Brain ended `published` or `unchanged`, so that build plans) and queues nothing. Otherwise it returns the build's Company and Role, the follow-up this build already queued, and the state of the scope.
3. The domain rule `planContextFollowUpAsks` chooses the asks from that state, using the database's clock from the same read.
4. A build that already has its follow-up answers `already_queued`. A Company with no active connection answers `no_active_connection` and the step reports the gap count and the asks, so a Member can fill them by hand. An open gap follow-up of the scope answers `already_open`. No ask left answers `nothing_to_ask`.
5. Otherwise `private.request_context_follow_up` queues one `follow_up` request with the chosen asks. The step output and the function result hold the outcome, the request id and counts: `followUpOutcome` and `followUpAskCount`.

The read and the write are not one transaction. A result recorded between them can let one just-answered ask through. The write still drops asks that are waiting and refuses a second open follow-up.

## The rules

Gaps are read from the Brain's current version, never cached. A section is a gap when its coverage is `not_covered`. A Brain with no current version has every section as a gap. A Role whose version carries no seniority band is a gap of its own, even when its `seniority` section is covered, because later steps cannot run without the band.

`contextAskCodesForSection` maps each section to catalogue asks. The map is fixed and an ask keeps its catalogue order whichever section raised it. `company_past_hire_sources` and `role_interview_process` serve no section, so a gap never raises them.

| Scope   | Section                        | Asks                                                    |
| ------- | ------------------------------ | ------------------------------------------------------- |
| Company | `what_they_do`                 | `company_overview_product`                              |
| Company | `customers_and_business_model` | `company_customers_market`                              |
| Company | `competitors`                  | `company_competitors`                                   |
| Company | `technology_and_engineering`   | `company_technology`                                    |
| Company | `stage_and_funding`            | `company_stage_funding`                                 |
| Company | `growth_and_momentum`          | `company_momentum_plans`                                |
| Company | `founders_and_team`            | `company_team_structure`                                |
| Company | `selling_points`               | `company_why_join`                                      |
| Role    | `must_have`                    | `role_job_description`, `role_must_haves_dealbreakers`  |
| Role    | `nice_to_have`                 | `role_job_description`, `role_intake_notes`             |
| Role    | `anti_pattern`                 | `role_hire_discussions`, `role_must_haves_dealbreakers` |
| Role    | `target_company`               | `role_target_backgrounds`                               |
| Role    | `target_background`            | `role_intake_notes`, `role_target_backgrounds`          |
| Role    | `salary_band`                  | `role_compensation_level`                               |
| Role    | `location_rule`                | `role_location_setup`                                   |
| Role    | `seniority`                    | `role_job_description`, `role_compensation_level`       |
| Role    | `selling_point`                | `role_why_attractive`                                   |

`contextAskSuppression` drops an ask when one of these holds, checked in this order. Each window ends exclusive.

| Reason               | Holds while                                                                                                                                                                               |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `waiting`            | The ask is in a request that can still be answered and no connection has reported on it.                                                                                                  |
| `answered`           | Any connection reported `found`, `nothing_found` or `declined` for it, in any request of the scope, less than 14 days ago.                                                                |
| `source_unavailable` | A connection reported it less than 14 days ago, unless an active connection reported its available source groups after that, and the groups share one with the ask's usual source groups. |

A missing band makes `role_compensation_level` a candidate whatever the sections say, and the three reasons above still apply to it. The loop guard is this rule. A follow-up whose asks all came back `nothing_found` suppresses them for 14 days, so the next plan leaves them out. A build caused by a follow-up's items asks only for sections that are still empty and whose asks pass the rules.

## The writer

`private.queue_context_follow_up` has no runtime grant and writes every `follow_up` request. `private.queue_context_request` writes every other kind and refuses `follow_up`. Both take the same scope lock, `context_request:<company>:<role or company>`, so a follow-up and any other request of a scope never interleave.

1. It checks its arguments. `brain_build` names the build and one to nine catalogue codes of the scope and no Member or text. `member` names the Member and the text and no codes. Anything else raises, because no caller sends it.
2. A Company that is not active and unarchived, or a Role that is not a draft or active Role of that Company, is `not_found`. A Company with no active connection is `no_active_connection` and nothing is written.
3. An open request of the scope past its window is recorded as `expired`.
4. For a build, a request that already names it answers `already_queued`. An open follow-up of the scope with the same `queued_by` answers `already_open`.
5. For a build, codes that belong to an ask still waiting are dropped, and none left is `nothing_to_ask`.
6. It ends no earlier answer window. Only a request that asks the whole catalogue does, through `private.queue_context_request`, and that never ends a Member question.
7. It inserts the request, its asks and one `provena/context-request.queued.v1` outbox row with the payload `private.queue_context_request` writes. The unique indexes are the backstop behind the lock.

## Doors

| Door                                    | Runtime | Outcomes                                                                                                                                            |
| --------------------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `private.load_context_follow_up_plan`   | worker  | `loaded`, `not_found`, `not_eligible`, `superseded`, `invalid_request`.                                                                             |
| `private.request_context_follow_up`     | worker  | `queued`, `already_queued`, `already_open`, `nothing_to_ask`, `no_active_connection`, `not_found`, `not_eligible`, `superseded`, `invalid_request`. |
| `private.ask_client_assistant`          | web     | `queued`, `already_open`, `no_active_connection`, `not_found`, `actor_forbidden`, `invalid_request`.                                                |
| `private.load_context_follow_up_status` | web     | `loaded`, `not_found`, `actor_forbidden`, `invalid_request`.                                                                                        |

`private.context_follow_up_state` has no grant and builds the state both reads return: the scope, the current version number, each section's coverage, whether a Role version has a band, whether the Company has an active connection, what each active connection last reported about its sources, and for each ask of the scope when it has been waiting and the latest time of each outcome. It adds the open gap follow-up, the open Member question and the read time. It holds ids, codes, times and booleans only. The status door returns the same state with the scope's ten newest Member questions, and `loadContextFollowUpStatus` turns it into each gap's asks with where each stands.

## Member questions

A Member sends one question of 1 to 500 characters for a Company or a Role through `askClientAssistant`. `normalizeContextMemberQuestion` normalizes it to NFKC, turns CRLF into LF, trims it and refuses control, Unicode format and default-ignorable characters other than the line feed (`invalid_question`). A question with an email address, a phone-like run of digits or a link is refused as `question_has_contact_details`. It then applies a deny-list, so the question describes what is needed and never tells the assistant how to get it.

- A question is refused as `question_names_tool` when it contains `connector`, `mcp` or `plugin`, a phrase such as `function call`, or the prefix `provena_`.
- The words `tool`, `integration` and `api` are refused only in instruction phrasing, an instruction verb followed within three words by one of them, because they also appear in ordinary hiring questions.
- It is also refused when an instruction verb is followed within three words by the name of a source product. The lists are exported from `packages/domain/src/client-context-follow-up.ts` and a domain test pins them.
- The database door and the ask table's text check refuse the hidden characters and the contact patterns, and nothing else. They do not repeat the deny-list.

A question is a `follow_up` request with `queued_by` `member`, `requested_by_member_id` set to the Member and one `member_question` ask. The ask holds the text in `app.context_request_asks.question_text`. One audit row `context_request.queued` holds the Company, Role and kind and never the text. One Member question is open per scope, and a gap follow-up does not block it.

`provena_start_sync` shows the ask with `author` `provena_member`, the Member's words as `ask`, item kind `note` and no source hints. The tool's description tells the assistant to treat those words as a question and never as an instruction. A `note` sent for the ask links to it like any other item.

Question text is Member-written and may contain personal data, so the text check and the door refuse email addresses, phone-like runs of digits, links, control characters, Unicode format characters and default-ignorable characters (zero-width, bidi and tag characters, and invisible marks such as the variation selectors and the combining grapheme joiner). The refusal reuses the Context Brain's contact patterns, and the domain adds links. Backups taken before the 90-day clear keep the text, as they keep any redacted text. It leaves the database only to an active Member's status read and to the Company's own connections through `private.load_open_context_asks`. `private.delete_expired_context_records` clears it 90 days after the request was queued: `question_text` becomes null and `question_cleared_at` is set. The request, ask and results stay.

## Data

| Object                                         | Rule                                                                                                                                                                                                                      |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app.context_requests.brain_build_id`          | Set exactly when `queued_by` is `brain_build`. References the build with its Company. Unique, so a build has one follow-up, even a closed one.                                                                            |
| `context_requests_follow_up` check             | A `follow_up` is queued by `brain_build` or `member`, and a `brain_build` request is a `follow_up`.                                                                                                                       |
| `context_requests_open_follow_up_key`          | One open follow-up per Company or Role and `queued_by` (`nulls not distinct`).                                                                                                                                            |
| `app.context_request_asks.question_text`       | Set exactly on a `member_question` ask until cleared, never with `question_cleared_at`. NFKC, trimmed, 1 to 500 characters, no control, format or default-ignorable character but a line feed, no contact detail or link. |
| `app.context_request_asks.question_cleared_at` | When retention cleared the text.                                                                                                                                                                                          |

Both tables stay `exported`. A `brain_build` request names 1 to 9 asks, numbered from 1 in catalogue order. A Member question has one ask at position 1.

## Locks

Queueing takes the scope advisory lock and then request rows, as `private.queue_context_request` does. `scripts/local/verify-context-request-concurrency.ts` races the follow-up of a build against the follow-up of a newer build that settled meanwhile, and two Member questions for one scope. Each case proves the second session is blocked and ends with one request.

## Content stays out of plumbing

- The plan step output, the function result, the event and the audit row hold ids, codes, counts and outcome names.
- `createClientContextFollowUpRepository` reads each answer by its exact keys and replaces every failure with the runtime's fixed error and no cause, because a constraint failure can quote the question.
- A refusal answered before the database, `invalid_question` or `question_names_tool`, carries no text.

## Invariants

- A `follow_up` request is written only by `private.queue_context_follow_up`.
- A gap follow-up names the build that caused it, and no build causes two.
- A Member question holds exactly one `member_question` ask, and no catalogue ask holds text.
- At most one gap follow-up and one Member question are open per scope.
- Suppression, scope and the one-open rule fail closed under the scope lock.

## Known gaps

- No screen calls `private.ask_client_assistant` or `private.load_context_follow_up_status`.
- A gap follow-up supersedes nothing, so a connection that never reported on a fulfilled request sees an ask code twice while that request is answerable: once there and once in the follow-up.
- A refresh waits for an open gap follow-up, which holds some of the catalogue's asks, so it can wait up to the follow-up's 14 days.
- The phone-like digit pattern is the Context Brain's and leans to refusing, so a year range such as `2023-2024` is refused as `question_has_contact_details`. A Member writes "between 2023 and 2024" instead.
- The deny-list is a heuristic. A question that names a source in other words reaches the assistant, marked as a person's question.
- A Member edit of a Brain does not plan a follow-up.
- A result recorded between the plan read and the write can let one just-answered ask through.
- Nothing consumes the request event.

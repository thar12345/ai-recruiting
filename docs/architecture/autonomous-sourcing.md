# Autonomous sourcing

Autonomous sourcing is a Beta section beside the chat-driven sourcing. A Member
switches it on or off for one Role, and starts one cycle at a time from the
Role's page. The switch, the tables the engine builds on and a stored policy row
exist. Switching on queues a build that adds recommended companies to the list and
then opens the first cycle; see
[autonomous-sourcing-target-list-build.md](autonomous-sourcing-target-list-build.md).
A cycle builds a list of target companies, writes a persona for each, runs one
Exa search for each persona and judges each profile it stores. A Member reviews the
judged results and approves them into the Ready pool; that is in
[autonomous-sourcing-review.md](autonomous-sourcing-review.md). The cycle is in
[autonomous-sourcing-cycle.md](autonomous-sourcing-cycle.md). The `role_personas` mode reads
one saved brief of the Role instead of the Brains; see
[autonomous-sourcing-brief.md](autonomous-sourcing-brief.md).

## Flow

1. The sidebar shows a Beta group with one link, Autonomous sourcing. The code is
   `apps/web/src/features/chat/components/chat-shell.tsx`.
2. `/beta/autonomous-sourcing` lists every active Role with its switch. The page
   is `apps/web/src/app/(workspace)/beta/autonomous-sourcing/page.tsx`. It calls
   `requireMember()` and renders the screen from `loadAutonomousSourcingHomeData`
   and, below the Roles in every state, the Current settings panel from
   `loadAutonomousSourcingPolicyData`. See [autonomous-sourcing-policy.md](autonomous-sourcing-policy.md).
3. The loader calls `private.load_autonomous_sourcing_home_v2` through the
   application port. A failed read, or an actor the door refuses, is
   `unavailable` and never draws as an empty list. No active Role is `empty`.
4. A Member flips a switch. The client posts the Role id, the wanted state, the
   Role's lock version and a new idempotency key to
   `apps/web/src/features/autonomous-sourcing/autonomous-sourcing-actions.ts`.
5. The action re-checks the active Member and calls
   `private.set_autonomous_sourcing`. It maps the outcome to a result and
   refreshes the page.
6. Switching on also queues a target list build in the same transaction, and
   that build opens the Role's first cycle when it ends. Switching off writes
   no build and leaves a queued one for the worker to end. The Role title links
   to the Role's page, where Start cycle opens a cycle.

## Components

| Layer       | File                                                                       |
| ----------- | -------------------------------------------------------------------------- |
| Application | `packages/application/src/autonomous-sourcing.ts`                          |
| Adapter     | `packages/database/src/autonomous-sourcing-repository.ts`                  |
| Client      | `packages/database/src/client.ts`, web runtime only                        |
| Migration   | `supabase/migrations/20261119165636_autonomous_sourcing_foundation.sql`    |
| Web loader  | `apps/web/src/features/autonomous-sourcing/autonomous-sourcing-data.ts`    |
| Web action  | `apps/web/src/features/autonomous-sourcing/autonomous-sourcing-actions.ts` |
| Switch      | `apps/web/src/components/ui/switch.tsx`                                    |

The repository reads every door result with exact keys and closed sets. An
unknown outcome, readiness, pause reason or a row shape the door cannot produce
throws the adapter's error. Identifiers that are not UUIDs are refused before
any query.

## Data

All tables are in `app`, hold no personal data except where noted, and are
reached only through doors. Composite `(id, role_id)` keys make every child row
stay inside one Role.

| Table                                                                                                                                 | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Status                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `app.autonomous_sourcing_policy_changes`                                                                                              | One row per operator change, exported. A trigger writes the matching version row. See [autonomous-sourcing-policy.md](autonomous-sourcing-policy.md).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `app.autonomous_sourcing_policy_versions`                                                                                             | Tuning numbers, one immutable row per version. The current policy is the highest `version_number`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | none                                                                                       |
| `app.autonomous_sourcing_settings`                                                                                                    | The switch of one Role, created by its first switch. `lock_version`, optional `monthly_cap_micro_usd`, which `private.set_autonomous_sourcing_monthly_cap` writes, the `pause_reason` with when it began, and the Resume mark `pause_override_reason` and `pause_override_cycle_number`. The cron's visit writes a pause, Resume lifts two of them, and a switch clears both. See [autonomous-sourcing-advance.md](autonomous-sourcing-advance.md). It also holds the `persona_mode`, `per_company` by default. See Persona mode below. Five more columns hold a Member's pause and a Member's extra round for the week, which are never a `pause_reason`. See [autonomous-sourcing-next-round.md](autonomous-sourcing-next-round.md). | `enabled`, plus a `pause_reason` that needs `enabled`                                      |
| `app.autonomous_sourcing_target_companies`                                                                                            | Companies to search for a Role, by `source_group` mentioned, member, recommended or market. `rank` orders the lookup queue only, and a company the planner dropped for low approval has `status_reason` `low_approval`. A Member adds a company (`added_by_member_id`, group `member`), and pins (`pinned`, `pinned_at`, `pinned_by_member_id`) or removes (`excluded`, `removed_at`, `removed_by_member_id`) one.                                                                                                                                                                                                                                                                                                                     | `pending_lookup`, `not_found`, `queued`, `searching`, `exhausted`, `dropped`               |
| `app.autonomous_sourcing_target_company_sources`                                                                                      | Why a company is listed: one row per company and group, with the reason shown, its place in the group and, for a mentioned row, the Role Brain item.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | none                                                                                       |
| `app.autonomous_sourcing_exclusions`                                                                                                  | Companies the engine never searches for a Role: the client's own and any a Member excludes. See [autonomous-sourcing-exclusions.md](autonomous-sourcing-exclusions.md).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | active, or lifted with `lifted_at`                                                         |
| `app.autonomous_sourcing_target_list_builds`                                                                                          | One build of a Role's target list. Pins the Role Brain, Company Brain and job description versions it read, and records cost and the first cycle it opened. See [autonomous-sourcing-target-list-build.md](autonomous-sourcing-target-list-build.md).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `queued`, `researching`, `confirming`, `completed`, `failed`                               |
| `app.autonomous_sourcing_target_proposals`                                                                                            | Every name a build's agent proposed, with its confirmation status and merge outcome or drop code.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `pending`, `confirmed`, `not_confirmed`, `uncertain`, `not_checked` for a recommended name |
| `app.autonomous_sourcing_role_starts`                                                                                                 | One start of a `role_personas` Role, by the sweep or a Member, with what it waits for. See [autonomous-sourcing-auto-start.md](autonomous-sourcing-auto-start.md).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `pending`, `opened`, `superseded`, `cancelled`                                             |
| `app.autonomous_sourcing_briefs`                                                                                                      | An immutable, fingerprinted brief of a Role. See [autonomous-sourcing-brief.md](autonomous-sourcing-brief.md).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | none                                                                                       |
| `app.autonomous_sourcing_cycles`                                                                                                      | One run of the engine. Records `policy_version_id`, cost and counts. Records the `persona_mode` and `brief_id` it opened with. The job type of its job run says which round function runs it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `queued`, `planning`, `searching`, `judging`, `reviewing`, `completed`, `failed`           |
| `app.autonomous_sourcing_persona_versions`                                                                                            | Search persona per target company. Immutable; a change is a new version. Records its cycle and Role Brain version.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | none                                                                                       |
| `app.autonomous_sourcing_role_personas` and four more tables                                                                          | The Role persona store: personas, immutable versions, the companies of a version, writer runs and uncovered companies. See [autonomous-sourcing-role-personas.md](autonomous-sourcing-role-personas.md).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `active`, `retired` for a persona; `writing`, `completed`, `failed` for a run              |
| `app.autonomous_sourcing_cycle_role_personas`, `app.autonomous_sourcing_persona_searches` and `app.autonomous_sourcing_search_yields` | The Role persona search plan: the personas a cycle's plan served, its searches saved before any is paid for, and what each search fingerprint last found. The cycle also records `persona_searches_planned_at` and `persona_search_plan_stop`. See [autonomous-sourcing-persona-searches.md](autonomous-sourcing-persona-searches.md).                                                                                                                                                                                                                                                                                                                                                                                                 |
| `app.autonomous_sourcing_persona_upkeeps` and `app.autonomous_sourcing_persona_upkeep_personas`                                       | The persona upkeep of a round: what it decided, why the writer was asked to run, and the numbers it froze for that run. See [autonomous-sourcing-persona-upkeep.md](autonomous-sourcing-persona-upkeep.md).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | none                                                                                       |
| `app.autonomous_sourcing_cycle_personas`                                                                                              | What a cycle did about each planned company: reused, wrote, skipped or never reached a persona.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `pending`, `drafting`, `ready`, `skipped`, `not_reached`                                   |
| `app.autonomous_sourcing_searches`                                                                                                    | One search of one company in one cycle, saved before any paid call.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `planned`, `dispatched`, `persisted`, `failed`, `ambiguous`, `not_sent`                    |
| `app.autonomous_sourcing_results`                                                                                                     | A person a search found. Unique per `(role_id, person_id)`. Links to `people` and a profile snapshot. `shown_at` is the first sight of the card.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | `awaiting_judgement`, `queued`, `hidden`, `not_judged`, `approved`, `rejected`             |
| `app.autonomous_sourcing_judgement_batches`                                                                                           | Up to eight results judged together, with attempts, the run and the cost. Carries `claim_token` and a lease.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `queued`, `claimed`, `persisted`, `failed`                                                 |
| `app.autonomous_sourcing_judgements`                                                                                                  | Final and model verdict, must-have readings, reason and seniority level and fit with prompt, Role Brain, snapshot and projection. A fit judgement adds the brief, persona version, nice-to-have readings and a repair record. Can quote profiles.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `judged`, `invalid`                                                                        |
| `app.autonomous_sourcing_move_reads`                                                                                                  | One row per judged result of a `role_personas` round: the willingness score, band, factors and summary, or why none exists. Once only. See [autonomous-sourcing-move-read.md](autonomous-sourcing-move-read.md).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | `reading`, `scored`, `not_enough_data`, `invalid`, `skipped`                               |
| `app.autonomous_sourcing_learnings`                                                                                                   | One pointer row per Role to its current learnings version, with a `lock_version`. See [autonomous-sourcing-learnings.md](autonomous-sourcing-learnings.md).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | none                                                                                       |
| `app.autonomous_sourcing_learning_versions`                                                                                           | One immutable version of a Role's learnings, written by the learning agent or by a Member's save. Holds no text.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | `agent` or `human_edit` source                                                             |
| `app.autonomous_sourcing_learning_lines`                                                                                              | The numbered lines of one version, with origin, stable key and the line each was edited from. Member-typed text can name people.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | `agent` or `human` origin                                                                  |
| `app.autonomous_sourcing_learning_line_decisions`                                                                                     | The review decisions a line cites. Both keys carry `role_id`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | none                                                                                       |
| `app.autonomous_sourcing_learning_examples`                                                                                           | The decisions a version keeps as examples for the judge.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `reject`, `approval` or `overrule` kind                                                    |
| `app.autonomous_sourcing_learning_dismissals`                                                                                         | A line a Member deleted, with the version that deleted it and its stable key.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | none                                                                                       |
| `app.autonomous_sourcing_learning_runs`                                                                                               | One run of the learning agent for a Role, with its pins, attempts, cost and counts. See [autonomous-sourcing-learning-agent.md](autonomous-sourcing-learning-agent.md).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | `queued`, `drafting`, `completed`, `superseded`, `failed`                                  |
| `app.autonomous_sourcing_learning_run_decisions`                                                                                      | The decisions a run sent to the agent, as ids and codes. Immutable.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | none                                                                                       |
| `app.autonomous_sourcing_role_brain_suggestions`                                                                                      | A note that the Members keep disagreeing with the judge in one way, against one approved Role Brain version, with kind, subject and threshold. See [autonomous-sourcing-role-brain-suggestions.md](autonomous-sourcing-role-brain-suggestions.md).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `open`, `dismissed`, `done`, `out_of_date`                                                 |
| `app.autonomous_sourcing_role_brain_suggestion_evidence`                                                                              | The review decisions a suggestion cites, by decision and Role together. Immutable.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | none                                                                                       |
| `app.autonomous_sourcing_role_brain_suggestion_checks`                                                                                | What the sweep last read for a Role: its decision count and approved version.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | none                                                                                       |
| `app.autonomous_sourcing_review_decisions`                                                                                            | Approve or reject with quick picks, a note, the judgement shown and the dwell time. Append-only; one original per result and superseded at most once.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `approved`, `rejected`                                                                     |

The persona, policy and review decision tables, the five learnings version
tables, the learning run decisions table and the suggestion evidence table carry the generic immutability trigger `private.reject_immutable_product_row`. It raises `55000` on update or
delete.

Constraints that carry the design:

- `autonomous_sourcing_cycles_one_open_key` allows one cycle per Role that is not
  `completed` or `failed`.
- `autonomous_sourcing_results_role_person_key` keeps a person from being found
  twice for one Role.
- A rejected decision needs a quick pick or a note. Quick picks must come from a
  closed list.
- `learnings_version_id` on cycles and judgements is a foreign key to a learnings
  version of the same Role, through `(learnings_version_id, role_id)`. The cycle doors
  write the version in force and the judge settle door writes the one it read.
- On a target company `pinned` is true exactly when `pinned_at` is set, `excluded`
  is true exactly when `removed_at` is set, the two `*_by_member_id` columns are
  set only with their flag, and a removed company is never pinned. Only the target
  edit doors write these columns. The cycle claim's upsert never touches them. The
  Role exclusion list never writes them either.

## Policy row

Version 1 is seeded by the migration with a fixed id and the origin `migration`.

| Column                                    | Value                    |
| ----------------------------------------- | ------------------------ |
| `cycle_cap_micro_usd`                     | `75000000`               |
| `monthly_role_cap_micro_usd`              | `500000000`              |
| `profiles_per_company`                    | `50`                     |
| `companies_per_cycle`                     | `15`                     |
| `reject_sample_percent`                   | `10`                     |
| `reject_sample_max`                       | `10`                     |
| `learning_lines_max`                      | `15`                     |
| `learning_examples_max`                   | `10`                     |
| `decision_batch_min`                      | `10`                     |
| `cycle_decided_percent`                   | `80`                     |
| `learning_decisions_max`                  | `150`                    |
| `company_drop_min_decisions`              | `10`                     |
| `company_drop_max_approval_percent`       | `10`                     |
| `persona_rewrite_min_rejects`             | `3`                      |
| `persona_rewrite_share_percent`           | `50`                     |
| `pause_queue_undecided_max`               | `150`                    |
| `pause_low_approval_max_percent`          | `5`                      |
| `pause_low_approval_min_decisions`        | `10`                     |
| `role_brain_suggestion_min_disagreements` | `5`                      |
| `market_daily_cap_micro_usd`              | `50000000`               |
| `market_lookup_reserve_micro_usd`         | `7000`                   |
| `market_news_reserve_micro_usd`           | `500000`                 |
| `market_credit_price_micro_usd`           | `300000`                 |
| `market_backfill_reserve_credits`         | `2`                      |
| `market_top_companies`                    | `50`                     |
| `market_dormant_after_days`               | `90`                     |
| `market_backfill_daily_limit_micro_usd`   | `40000000`               |
| `market_signal_rules_json`                | the default signal rules |
| `market_news_industry_limit`              | `10`                     |
| `market_news_lookback_days`               | `90`                     |
| `market_news_dedupe_days`                 | `14`                     |
| `market_news_confirmations_per_task`      | `5`                      |
| `market_targets_per_cycle`                | `5`                      |
| `market_targets_max`                      | `30`                     |
| `market_fit_min_headcount`                | `200`                    |
| `market_fit_headcount_max_age_days`       | `30`                     |
| `low_approval_cycle_count`                | `2`                      |
| `personas_per_role_max`                   | `15`                     |
| `persona_source_companies_max`            | `12`                     |
| `persona_company_pool`                    | `40`                     |
| `searches_per_cycle_max`                  | `40`                     |
| `profiles_per_search`                     | `50`                     |
| `market_searches_per_persona`             | `1`                      |
| `market_spend_share_max_percent`          | `25`                     |
| `search_min_new_percent`                  | `10`                     |
| `search_cooldown_days`                    | `30`                     |
| `judged_per_cycle_max`                    | `200`                    |
| `persona_retire_min_decisions`            | `15`                     |
| `persona_retire_max_approval_percent`     | `5`                      |
| `unverifiable_must_have_percent`          | `70`                     |
| `unverifiable_must_have_min_judged`       | `30`                     |
| `review_undo_hours`                       | `24`                     |
| `learning_outcome_weight_percent`         | `50`                     |
| `autostart_roles_created_from`            | null (unset)             |
| `move_read_enabled`                       | `true`                   |

The last two columns say how many of a cycle's judge rejections are drawn into the
review queue. They were added with a default, which leaves the row immutable, so
version 1 holds 10 and 10. A check keeps the share between 0 and 100 and the cap
between 0 and 50. See [autonomous-sourcing-review.md](autonomous-sourcing-review.md).
`learning_lines_max` and `learning_examples_max` were added the same way and size a
Role's learnings list and its examples. A check keeps lines between 1 and 50 and
examples between 0 and 50. The lines setting caps the whole list, Members' lines and the
agent's, so an operator may set it up to 50; the agent adds at most the smaller of the
setting less the Members' lines and 15 in one run. An operator may set examples at most 10,
the number the active learning prompt's output schema accepts. See [autonomous-sourcing-learnings.md](autonomous-sourcing-learnings.md).
`decision_batch_min`, `cycle_decided_percent` and `learning_decisions_max` were added the
same way. They set when a learning run is due and how many decisions it reads. See
[autonomous-sourcing-learning-agent.md](autonomous-sourcing-learning-agent.md).
`company_drop_min_decisions` and `company_drop_max_approval_percent` say when a company
is dropped for low approval: at least that many current decisions, with approvals under
that percent of them. `persona_rewrite_min_rejects` and `persona_rewrite_share_percent`
say when one quick pick among a persona's rejects is a cluster worth a rewrite: at least
that many rejects, with the pick on at least that percent of them. A check keeps each
column inside its range. See [autonomous-sourcing-personas.md](autonomous-sourcing-personas.md).
`pause_queue_undecided_max`, `pause_low_approval_max_percent` and `pause_low_approval_min_decisions`
say when a whole Role pauses: more waiting results than the first, or `low_approval_cycle_count`
cycles in a row (1 to 10, added with a default of 2, so version 1 reads 2) with fewer approvals
than the second after at least the third in decisions. The sweep reads the count from the policy
version in force, like the other three. They are not the per-company drop above. See [autonomous-sourcing-advance.md](autonomous-sourcing-advance.md).
`role_brain_suggestion_min_disagreements` is how many current decisions must disagree with the
judge in one way before a Role Brain suggestion is raised, between 2 and 100. See
[autonomous-sourcing-role-brain-suggestions.md](autonomous-sourcing-role-brain-suggestions.md).
The seven `market_` columns were added the same way. They set the market's daily spend cap, what
one Exa lookup, one news call and one Crustdata backfill hold against it (the backfill is credits
at the credit price), how many market companies a list shows, and how many quiet days make a
company dormant. A check keeps each column inside its range. See
[market-signals.md](market-signals.md). `market_backfill_daily_limit_micro_usd` is the most the Crustdata
headcount backfill may hold and spend in one UTC day, a share of the cap. A check keeps it positive, and the
cap binds as well. See [market-headcount-backfill.md](market-headcount-backfill.md). `market_signal_rules_json`
holds the fade months of the ten market signal kinds, the weights, the grace days and the thresholds of the
three data rules. A check validates its shape and the domain is the only reader of the numbers. See
[market-openness-score.md](market-openness-score.md). The four `market_news_` columns were added with a default,
which leaves the row immutable. They set how many industries the daily news research covers (0 to 100, and 0
turns industry research off), how many days back it reads (1 to 730), how many days either side of a stored news
signal make a same-kind event a repeat (0 to 90), and how many strong events for untracked companies one task
may confirm (0 to 20). See [market-news-research.md](market-news-research.md). The four
`market_targets_` and `market_fit_` columns were added the same way. They say how many fitting market
companies a cycle adds to a Role's list (0 to 50, and 0 turns the group off), the most queued market-only
companies a list holds (0 to 500, and 0 leaves no room), the fewest people a company may have (1 to 10000000) and the oldest
snapshot its headcount may come from, in days (1 to 365). A cycle reads them from the policy version it pinned.
See [market-signals.md](market-signals.md).

The last eighteen columns belong to the Role personas mode. Sixteen are whole numbers, `autostart_roles_created_from`
is a date that is null while automatic start is off, and `move_read_enabled` is a switch. The willingness read
reads the switch and nothing else reads it. See [autonomous-sourcing-policy.md](autonomous-sourcing-policy.md) and
[autonomous-sourcing-move-read.md](autonomous-sourcing-move-read.md).

Code reads these numbers and never holds them. An operator changes them through
`private.set_autonomous_sourcing_policy`, which adds a version without a release;
see [autonomous-sourcing-policy.md](autonomous-sourcing-policy.md).
`private.current_autonomous_sourcing_policy` returns the highest version and raises
`55000` when none exists, and when a change row has no version row. It is a helper
with no runtime grant. `private.load_autonomous_sourcing_policy` returns every
setting to the Current settings panel on the Beta home, read-only.
`private.load_autonomous_sourcing_home` still returns the first four numbers, and
the page does not show them.

The table is `migration-recreated` in
`infrastructure/backups/production-classification.json`. The recovery drill
replays migrations and then restores data, so a seeded table cannot also be
exported. The other tables are `exported`. A cycle's `policy_version_id`
points at a version id. Version 1 has the fixed seed id, which the migrations recreate. An operator
version is written by a trigger from its row in the exported table
`app.autonomous_sourcing_policy_changes`, with the same id, so a restore finds it too.
See [autonomous-sourcing-policy.md](autonomous-sourcing-policy.md).

## Doors and authority

| Door                                                        | Caller           | Purpose                                                                          |
| ----------------------------------------------------------- | ---------------- | -------------------------------------------------------------------------------- |
| `private.load_autonomous_sourcing_home_v2`                  | `provena_web`    | The policy and up to 500 active Roles with switch and readiness.                 |
| `private.set_autonomous_sourcing`                           | `provena_web`    | Switch a Role on or off, audited and idempotent.                                 |
| `private.move_autonomous_sourcing_to_role_personas`         | `provena_web`    | Move a Role to the Role personas mode, once, audited and idempotent.             |
| `private.load_autonomous_sourcing_persona_modes`            | `provena_web`    | The persona mode of up to 500 Roles.                                             |
| `private.start_autonomous_sourcing_role_personas`           | `provena_web`    | A Member's start of a `role_personas` Role.                                      |
| `private.load_autonomous_sourcing_start_state`              | `provena_web`    | Whether Roles run, what they wait for and their newest start.                    |
| `private.enrol_autonomous_sourcing_role`                    | `provena_worker` | Start one new Role for the sweep. Three more doors list and record starts.       |
| `private.open_autonomous_sourcing_persona_cycle`            | `provena_worker` | Open a persona round on a brief, with every pin.                                 |
| `private.claim_autonomous_sourcing_persona_cycle`           | `provena_worker` | Claim a persona round for a step. Its stage lookups claim is a twin.             |
| `private.move_autonomous_sourcing_persona_cycle_stage`      | `provena_worker` | Move a persona round to `searching` or `judging`.                                |
| `private.finalize_autonomous_sourcing_persona_cycle`        | `provena_worker` | Close a persona round `completed` with its counts and pins.                      |
| `private.dead_letter_autonomous_sourcing_persona_cycle`     | `provena_worker` | Fail a persona round after exhausted retries.                                    |
| `private.load_autonomous_sourcing_persona_cycle_writer`     | `provena_worker` | Where the persona writer stands for a round.                                     |
| `private.load_autonomous_sourcing_cycle_panel`              | `provena_web`    | The newest cycle of a Role, one shape for both modes.                            |
| `private.load_autonomous_sourcing_brief_inputs`             | `provena_worker` | The raw inputs of a Role's brief. Reads only.                                    |
| `private.save_autonomous_sourcing_brief`                    | `provena_worker` | Save a brief once, refused when the Brains or the stage moved.                   |
| `private.load_autonomous_sourcing_brief`                    | `provena_worker` | Read a saved brief of a Role.                                                    |
| `private.begin_autonomous_sourcing_persona_run`             | `provena_worker` | Open a persona-writing run and return the writer's inputs.                       |
| `private.complete_autonomous_sourcing_persona_run`          | `provena_worker` | Write the writer's answer in one transaction, or nothing.                        |
| `private.fail_autonomous_sourcing_persona_run`              | `provena_worker` | End a writing run with a closed reason.                                          |
| `private.load_autonomous_sourcing_role_personas`            | `provena_web`    | The active personas of a Role with their companies and numbers.                  |
| `private.current_autonomous_sourcing_policy`                | none             | Current policy row for doors that open a cycle.                                  |
| `private.set_autonomous_sourcing_policy`                    | none             | An operator changes some settings, audited, with the version as a compare.       |
| `private.describe_autonomous_sourcing_policy`               | none             | An operator reads the current settings and the changes.                          |
| `private.load_autonomous_sourcing_policy`                   | `provena_web`    | The current version, its reason and its settings.                                |
| `private.load_autonomous_sourcing_target_list`              | `provena_web`    | A Role's target companies in the planner's order, with sources.                  |
| `private.autonomous_sourcing_target_order`                  | none             | The one order of a Role's companies: pins, group, then approval.                 |
| `private.record_autonomous_sourcing_mentioned_sources`      | none             | Writes the mentioned source rows of one Role Brain version.                      |
| `private.set_autonomous_sourcing_target_pin`                | `provena_web`    | Pin a company to the top of the list, or unpin it.                               |
| `private.remove_autonomous_sourcing_target`                 | `provena_web`    | Remove a company and settle its planned searches as not sent.                    |
| `private.restore_autonomous_sourcing_target`                | `provena_web`    | Bring a removed company back, unpinned.                                          |
| `private.edit_autonomous_sourcing_target`                   | none             | The one edit the three doors above call.                                         |
| `private.load_autonomous_sourcing_exclusions`               | `provena_web`    | A Role's active exclusions and which one covers each listed company.             |
| `private.add_autonomous_sourcing_exclusion`                 | `provena_web`    | Exclude a listed company or a typed name.                                        |
| `private.lift_autonomous_sourcing_exclusion`                | `provena_web`    | Stop excluding a company.                                                        |
| `private.add_autonomous_sourcing_target_company`            | `provena_web`    | Add a company by name and website and queue its Exa check.                       |
| `private.load_autonomous_sourcing_learnings`                | `provena_web`    | A Role's learnings, the limits in force and the decisions each line cites.       |
| `private.edit_autonomous_sourcing_learnings`                | `provena_web`    | Save a Role's whole list of learnings as its next version.                       |
| `private.load_autonomous_sourcing_advance_v3`               | `provena_web`    | What the engine is doing for a Role: its pause or hold, queue and next start.    |
| `private.resume_autonomous_sourcing`                        | `provena_web`    | Lift a queue_full or low_approval pause.                                         |
| `private.pause_autonomous_sourcing_by_member`               | `provena_web`    | A Member's pause, which holds the next round and stops nothing else.             |
| `private.resume_autonomous_sourcing_v2`                     | `provena_web`    | Lift a Member's pause, or pass a stored pause to the door above.                 |
| `private.request_autonomous_sourcing_extra_round`           | `provena_web`    | One more round in a week whose approvals reached the weekly target.              |
| `private.update_role_weekly_approval_target`                | `provena_web`    | Set a Role's weekly approval target, 1 to 50.                                    |
| `private.load_autonomous_sourcing_role_summary`             | `provena_web`    | Cycle, results waiting, week against target, spend against cap, pause, next.     |
| `private.load_autonomous_sourcing_week_rule`                | `provena_web`    | The time zone the approval week runs on.                                         |
| `private.advance_autonomous_sourcing_persona_role`          | `provena_worker` | One visit to one `role_personas` Role. Opens nothing. Two doors list and open.   |
| `private.request_autonomous_sourcing_cycle_v2`              | `provena_web`    | Run next cycle now, refused before a batch of decisions.                         |
| `private.list_autonomous_sourcing_roles_to_advance`         | `provena_worker` | The switched-on Roles the cron visits.                                           |
| `private.advance_autonomous_sourcing_role`                  | `provena_worker` | One visit to one Role: pause, clear, wait or open a cycle.                       |
| `private.raise_autonomous_sourcing_role_brain_suggestions`  | `provena_worker` | The cron's sweep: raise, extend and close Role Brain suggestions.                |
| `private.load_autonomous_sourcing_role_brain_suggestions`   | `provena_web`    | A Role's open and recent Role Brain suggestions with the decisions they cite.    |
| `private.resolve_autonomous_sourcing_role_brain_suggestion` | `provena_web`    | Dismiss a suggestion or mark it done.                                            |
| `private.load_autonomous_sourcing_activity`                 | `provena_web`    | A Role's cycles with their cost, and the month's spend by source.                |
| `private.load_autonomous_sourcing_move_reads`               | `provena_web`    | The willingness reads of up to 200 reviewable results of a Role.                 |
| `private.load_autonomous_sourcing_role_review_queue`        | `provena_web`    | A page of the review queue of a persona Role, with counts and recent decisions.  |
| `private.set_autonomous_sourcing_monthly_cap`               | `provena_web`    | Set a Role's monthly cap, pausing or resuming it through the engine's rule.      |
| `private.load_autonomous_sourcing_review_metrics`           | `provena_web`    | The review quality figures of a Role or of every Role, split by version.         |
| `private.load_autonomous_sourcing_outcome_metrics`          | `provena_web`    | Cost per approved candidate and what came of approval, for a Role or every Role. |

The Role page and cycle doors are in
[autonomous-sourcing-cycle.md](autonomous-sourcing-cycle.md), and the review doors in
[autonomous-sourcing-review.md](autonomous-sourcing-review.md). The persona doors
are in [autonomous-sourcing-personas.md](autonomous-sourcing-personas.md), the
search doors in [autonomous-sourcing-searches.md](autonomous-sourcing-searches.md)
the judge doors in [autonomous-sourcing-judgement.md](autonomous-sourcing-judgement.md)
the five worker doors of the willingness read in [autonomous-sourcing-move-read.md](autonomous-sourcing-move-read.md)
the learnings doors in [autonomous-sourcing-learnings.md](autonomous-sourcing-learnings.md)
the learning run doors in [autonomous-sourcing-learning-agent.md](autonomous-sourcing-learning-agent.md)
the Role Brain suggestion doors in
[autonomous-sourcing-role-brain-suggestions.md](autonomous-sourcing-role-brain-suggestions.md)
the activity and cap doors in
[autonomous-sourcing-activity.md](autonomous-sourcing-activity.md)
and the review metrics and outcome metrics doors in
[autonomous-sourcing-metrics.md](autonomous-sourcing-metrics.md).

`private.load_autonomous_sourcing_home` stays for a build that decodes the earlier readiness
set. It never reports a missing band.

No application login holds a privilege on any of these tables. Row-level
security is on, and the only policy is `backup_select` for `provena_backup`.
Any active Member may switch any Role. There is no per-Company Member scope.

## Persona mode

A Role runs in one of two modes. `per_company` is the engine this page describes, with one persona for each
target company. `role_personas` is the second way of working, where a persona is a kind of person across
companies. Every Role is `per_company` until it moves, and a Role with no settings row reads as `per_company`.

- `private.guard_autonomous_sourcing_persona_mode` raises `55000` on any change of the settings column
  except `per_company` to `role_personas`, so a Role never moves back.
- `private.pin_autonomous_sourcing_cycle_persona_mode` runs before a cycle insert. It reads the Role's
  settings row for share and raises `55000` when the cycle's mode differs from the Role's. A door that does
  not name the column inserts `per_company`, so the engine of this page cannot open a cycle for a
  `role_personas` Role. The same trigger raises `55000` on any later change of a cycle's mode.
- `private.list_autonomous_sourcing_roles_to_advance` lists only `per_company` Roles, so the cron skips the
  others. See [autonomous-sourcing-advance.md](autonomous-sourcing-advance.md).

`private.move_autonomous_sourcing_to_role_personas` runs in this order.

1. Check the active Member pair, else `actor_forbidden`. Refuse a missing field as `invalid_request`.
2. Find the Role, else `role_not_found`. Lock the Company for share, the Role for no key update, the Role
   Brain and Company Brain for share, then the settings row for update, the order of the cron's visit.
3. Answer a repeat of a finished request as `replayed` and a reused key with other input as
   `idempotency_conflict`. A Role already in `role_personas` is `unchanged`.
4. Refuse a stale lock version as `state_conflict`, a Role whose cycle is not `completed` or `failed` as
   `cycle_active`, and a Role with a build `queued`, `researching` or `confirming` as
   `target_list_build_active`.
5. Set the mode and add one to `lock_version`, or insert a settings row with the switch off for a Role that
   never had one. Write one `autonomous_sourcing.persona_mode_moved` audit row and a 24 hour idempotency
   record. It writes no outbox row and leaves the switch and any pause as they are.

A move and a cycle insert that race both end in a refusal: the move finds the open cycle, or the cycle waits
for the settings row and then fails the pin. The command in `packages/application/src/autonomous-sourcing/persona-mode.ts`
refuses with `feature_disabled` before the database is reached while `AUTONOMOUS_SOURCING_ROLE_PERSONAS_ENABLED`
is off. The web reads the mode through `private.load_autonomous_sourcing_persona_modes`, because the doors that
load a Role or the home list return a fixed set of keys.

A `role_personas` Role's rounds are opened by `private.open_autonomous_sourcing_persona_cycle` and run by a second
function. See [autonomous-sourcing-persona-cycle.md](autonomous-sourcing-persona-cycle.md). A new Role of that mode
starts without the switch below, and a Member can start any Role of it, by a core that calls the helpers the switch
calls and queues a build that opens no `per_company` cycle. See
[autonomous-sourcing-auto-start.md](autonomous-sourcing-auto-start.md). The round judges the people it stores with the fit judge, one profile at a time. See
[autonomous-sourcing-fit-judge.md](autonomous-sourcing-fit-judge.md). It then reads each person who goes to review for
willingness to move, as an extra signal that never changes a verdict. See
[autonomous-sourcing-move-read.md](autonomous-sourcing-move-read.md).

## Switch

`private.set_autonomous_sourcing` runs in this order.

1. Check the active `(member_id, auth_user_id)` pair, else `actor_forbidden`.
2. Refuse a missing field or a negative lock version as `invalid_request`.
3. Find the Role, else `role_not_found`.
4. Lock the Company for share, the Role for no key update, then the Role Brain,
   the Company Brain and the settings row. The Role lock serializes the first
   insert of a settings row. Read the seniority band of the Role Brain's current
   version.
5. Look up the idempotency record for scope `autonomous_sourcing.set:<role>` and
   the request hash of the actor, Role, wanted state and lock version. The same
   hash replays the stored answer as `replayed`. Another hash, or an unfinished
   record, is `idempotency_conflict`.
6. When switching on, refuse unless the readiness rule below holds.
7. When the state already equals the request, return `unchanged` with no write
   and no audit row. This check precedes the lock version compare, so a stale
   repeat is never a conflict.
8. When the lock version differs, return `state_conflict`.
9. Upsert the settings row, clear the pause and the Resume mark and add one to `lock_version`. When
   switching on, call `private.record_autonomous_sourcing_client_exclusion`, which
   writes or refreshes the Role's own Company as its exclusion with no provider
   call, `private.queue_autonomous_sourcing_target_list_build`, which asks for
   the list build and the first cycle, and `private.track_autonomous_sourcing_market_targets`,
   which tracks the companies the Role already lists. See [market-signals.md](market-signals.md).
   Write one `autonomous_sourcing.enabled` or
   `autonomous_sourcing.disabled` audit row with the before and after state, and a
   24 hour idempotency record. The build and its outbox event are described in
   [autonomous-sourcing-target-list-build.md](autonomous-sourcing-target-list-build.md).

Switching off is always allowed. The readiness rule gates switching on only.

Closed outcomes: `enabled`, `disabled`, `unchanged`, `replayed`,
`actor_forbidden`, `invalid_request`, `role_not_found`, `role_inactive`,
`role_brain_not_approved`, `company_brain_missing`, `seniority_band_missing`,
`state_conflict`, `idempotency_conflict`.

## Target company edits

The three edit doors call `private.edit_autonomous_sourcing_target`, which is
audited and idempotent. It runs these steps in order and returns the first outcome
that applies.

1. `actor_forbidden` unless the Member pair is active.
2. `invalid_request` for a command that is not `pin`, `remove` or `restore`, for a
   pin flag that is missing from a pin or present on another command, and for any
   null identifier or a negative lock version.
3. `not_found` for a company that is not on the Role.
4. It locks the Role's open cycle, then the company, never the Role or the
   Company. The dispatch door locks the cycle before the Role, so the order keeps
   the two from deadlocking.
5. A stored request with the same key replays its answer as `replayed`. The same
   key with another request is `idempotency_conflict`. Scope is
   `autonomous_sourcing.target_list:<role id>`.
6. `unchanged` when the company already is as asked. This comes before the lock
   version is compared, so a stale repeat never reports a conflict.
7. `state_conflict` when `lock_version` differs from the one the page showed.
   Another Member's edit and the engine's own claim both move it.
8. `target_removed` for a pin of a removed company.

A change adds one to `lock_version` and writes one `app.audit_events` row,
`autonomous_sourcing.target_pinned`, `target_unpinned`, `target_removed` or
`target_restored`, and one idempotency record. The audit row holds identifiers and
flags only: the Role and company ids, `pinned`, `removed`, `requeued`, the lock versions
and the ids of the searches a removal settled. A pin of a company the planner dropped for
low approval queues it again and sets `requeued`. A pin stores the time and the Member and
orders pins oldest first. A removal clears the pin, stores the time and the Member,
and settles each `planned` search of the company under its row lock as `not_sent`
with `target_removed` and no cost. A search that was `dispatched`, `persisted`,
`failed` or `ambiguous` has been paid for and stays as it is. A restore clears the
removal and does not pin the company again.

## Readiness rule

Switching on needs all of these, checked in this order.

| Check                | Condition                                                                | Refusal                   |
| -------------------- | ------------------------------------------------------------------------ | ------------------------- |
| Role active          | Role `active` and not archived, in an `active`, unarchived Company.      | `role_inactive`           |
| Role Brain approved  | `current_version_id` is set and `latest_approved_version_id` equals it.  | `role_brain_not_approved` |
| Company Brain exists | A `company_brains` row of the Role's Company has a `current_version_id`. | `company_brain_missing`   |
| Seniority band set   | The Role Brain's current version has a `seniority_band_json`.            | `seniority_band_missing`  |

The check reads the band, not the coverage of the Seniority section. The band is
described in [roles-companies-and-brains.md](roles-companies-and-brains.md#seniority-band).
The home door reports the second to fourth checks as `readiness` for each Role
(`ready`, `role_brain_not_approved`, `company_brain_missing` or
`seniority_band_missing`). The page disables the switch of an off Role that is not
ready and links the reason with `aria-describedby`.

The same band check gates every cycle and every Member-requested target list build, so a
Role that was switched on before it had a band, or whose band is cleared after the
switch, opens nothing. `private.autonomous_sourcing_cycle_blocker` and
`private.autonomous_sourcing_target_list_build_blocker` answer `seniority_band_missing`
after `company_brain_missing`, reading the band of the approved version, which the approval
check before it requires to be the current one. See the blocker lists in
[autonomous-sourcing-cycle.md](autonomous-sourcing-cycle.md#start-blockers),
[autonomous-sourcing-advance.md](autonomous-sourcing-advance.md#states) and
[autonomous-sourcing-target-list-build.md](autonomous-sourcing-target-list-build.md).

The client's size and funding are not a switch-on check. They gate the cycle: a Role
whose client has no recorded stage can be switched on and cannot start a cycle. See
[autonomous-sourcing-company-stage.md](autonomous-sourcing-company-stage.md).

## Web mapping

The action accepts exactly `roleId`, `enabled`, `expectedLockVersion` and
`idempotencyKey`. Any other, repeated or missing field is `invalid` before a
database is opened.

| Outcome                                                                                       | Result                                              |
| --------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `enabled`, `disabled`, `unchanged`, `replayed`                                                | Success with the stored switch.                     |
| `actor_forbidden`                                                                             | Redirect to `/not-authorized`.                      |
| `role_inactive`, `role_brain_not_approved`, `company_brain_missing`, `seniority_band_missing` | The matching refusal message.                       |
| `state_conflict`, `idempotency_conflict`                                                      | `state_conflict`; the page shows the current state. |
| `role_not_found`                                                                              | `not_found`.                                        |
| `invalid_request`, an unknown outcome, a thrown error                                         | `invalid` or `unavailable`, never success.          |

A refusal of a stale page refreshes the list. A Role that is no longer active or
no longer exists is not refreshed, so its message stays until the next load.

A Role in `role_personas` shows one line with a link to `/v2/sourcing?role=<roleId>`. On the Role pages it
replaces the cycle panel and the pause banner, and the tabs leave out Searches, whose page stays reachable by
its address. On the home list it replaces the switch. A Role whose mode cannot be read is drawn as
unavailable, never as `per_company`. The move has a server action,
`apps/web/src/features/autonomous-sourcing/autonomous-sourcing-persona-mode-actions.ts`, that accepts exactly
`roleId`, `expectedLockVersion` and `idempotencyKey` and maps `cycle_active`, `target_list_build_active`,
`state_conflict`, `feature_disabled`, `not_found` and `invalid` to refusals. No screen calls it yet.

Each company row on the Companies page has a menu with Pin to top or Unpin, and
Remove, and a removed row offers only Restore. Three actions in
`apps/web/src/features/autonomous-sourcing/autonomous-sourcing-company-actions.ts`
accept exactly `roleId`, `targetCompanyId`, `expectedLockVersion` and
`idempotencyKey`, plus `pinned` for the pin action. Any other, repeated or missing
field is `invalid` before a Member is read or a database opened.

| Outcome                                                              | Result                                     |
| -------------------------------------------------------------------- | ------------------------------------------ |
| `pinned`, `unpinned`, `removed`, `restored`, `unchanged`, `replayed` | Success, and the Companies page refreshes. |
| `actor_forbidden`                                                    | Redirect to `/not-authorized`.             |
| `state_conflict`, `idempotency_conflict`, `target_removed`           | `conflict`; the page refreshes.            |
| `not_found`                                                          | `not_found`.                               |
| `invalid_request`, an unknown outcome, a thrown error                | `invalid` or `unavailable`, never success. |

One status region says what the last edit did. Each menu item keeps one
idempotency key while its answer is unknown, so a retry repeats the request.

The row menu also offers Exclude from this Role, and the page ends with the
Exclusions section. Both are described in [autonomous-sourcing-exclusions.md](autonomous-sourcing-exclusions.md).
The Add company dialog, the add door and the check that confirms a Member's company
are described in [autonomous-sourcing-member-companies.md](autonomous-sourcing-member-companies.md).
The Refresh button and the build that merges recommended companies into the list are
described in [autonomous-sourcing-target-list-build.md](autonomous-sourcing-target-list-build.md).

## Known gaps

- The seniority band is checked when a cycle or a target list build starts. A cycle already in
  flight keeps the Role Brain version it pinned and runs to its end whether or not that version has
  a band, and a build the switch or a cycle queued reads the version it pinned.
- The cycle worker, the target list build worker, the learning run doors and the cron's visit read the switch, and nothing else does.
- Only a cycle pins a policy version. Target list builds, Member company checks and the cycle
  blocker read the current one. A change to the market numbers waits for the next UTC day's
  run row and a change to the market signal rules for the next daily evaluation. See
  [autonomous-sourcing-policy.md](autonomous-sourcing-policy.md).
- The page lists active Roles only. A Role that is switched on and later stops
  being active drops off the page and cannot be switched off from it.
- The claim of a cycle adds market companies to the list, and the list can hold market-only companies that no
  longer fit, because fit is checked when a company is added. See [market-signals.md](market-signals.md).
- Approvals change a company's order and can drop it on the next claim of a cycle, but
  they do not queue a target list build. See
  [autonomous-sourcing-target-list-build.md](autonomous-sourcing-target-list-build.md).

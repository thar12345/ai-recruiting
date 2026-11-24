# Runbook: Autonomous sourcing policy

Mixed. Local steps are local-disposable. `staging` is hosted: read `guardrails.md` first and stop for approval. `production` runs only through `autonomous-sourcing-policy-production.yml`; a local shell cannot satisfy its guard.

Contents: trigger, commands, what a change does, local steps, hosted steps, verification, after a restore, rollback, evidence, drift.

## Trigger

An owner asks to change a tuning number of the autonomous sourcing engine without a release: a cap, a batch size, a threshold, a market limit or the market signal rules. Every one of the numbers is a column of `app.autonomous_sourcing_policy_versions`. The defaults, the limits and when each change starts to count are the settings catalogue in `packages/domain/src/autonomous-sourcing/policy.ts`; `show` prints the current values with when each one applies.

A Member never changes these. A Member sets a Role's own monthly cap in the web app, and that is a different door.

## Commands in the tree

| Command                                                                                                                                                                                                             | Source                                            | Effect                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm --silent autonomous-sourcing:policy show --environment <local\|staging\|production> [--history <1-200>] [--json]`                                                                                             | `scripts/operators/autonomous-sourcing-policy.ts` | Reads the current version and its changes in one read-only transaction as `provena_migrator`. Prints `Autonomous sourcing policy: version=<n> origin=<migration\|operator> ...`, one `setting=<key> value=<v> applies=<when>` line for each of the 36 settings, then one `history ...` line for each change, newest first. Never prints a reason. |
| `pnpm --silent autonomous-sourcing:policy set --environment <local\|staging\|production> --expected-version <n> --actor-member-id <uuid> --reason-file <path> (--changes '<json object>' \| --changes-file <path>)` | `scripts/operators/autonomous-sourcing-policy.ts` | Calls `private.set_autonomous_sourcing_policy` as `provena_migrator` in one transaction with a 2 s lock timeout and a 10 s statement timeout. Prints the outcome line below. Writes one exported change row, the version row it mirrors and one audit row.                                                                                        |
| `.github/workflows/autonomous-sourcing-policy-production.yml`                                                                                                                                                       | `.github/workflows/`                              | The only production path (below).                                                                                                                                                                                                                                                                                                                 |

The reason is read from a file, never from a flag, because pnpm prints a script's command line, arguments included, unless it runs with `--silent`. Write it without a trailing newline: `printf '%s' "<why>" > reason.txt`. The file holds one trimmed text of 1 to 1000 characters, and no personal data.

Keys are column names. Money is an integer number of millionths of a US dollar: 75000000 is $75. A change names only the settings to change; the rest keep their value. The rules document (`market_signal_rules_json`) is replaced whole, so read it with `show --json` and send the complete document.

Outcome line: `Autonomous sourcing policy: <outcome> version=<n> changed=<keys> roles_over_monthly_cap=<n>`.

| Outcome            | Meaning                                                                                                                         | Exit |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------- | ---- |
| `changed`          | One change row, its version row and one audit row were written. `version` is the new version.                                   | 0    |
| `unchanged`        | Every named setting already has that value, whatever `--expected-version` says. Nothing was written.                            | 0    |
| `version_conflict` | The named settings differ and the current version is not the one you read. `version` is the current one. Read again and decide. | 1    |
| `invalid_request`  | Nothing was written. One `problem setting=<key> code=<code> minimum=<n> maximum=<n>` line follows for each problem.             | 1    |

A usage error (a missing or repeated flag, a changes file that is not JSON) prints the usage text and exits 2. Any other failure prints `Autonomous sourcing policy command failed.` and exits 1. `DIRECT_URL`, the reason and every value you typed stay out of the output, and the reason is never in a command line.

Problem codes: `unknown_setting`, `not_an_integer`, `below_minimum`, `above_maximum`, `invalid_rules`, and four rules between settings: `cycle_cap_above_monthly_cap`, `backfill_limit_above_market_cap` (the market backfill limit above the market day's cap), `reserve_above_market_cap` (a market reserve above the market day's cap) and `market_targets_per_cycle_above_max`. The market group is switched off by a per-cycle number of 0 or a maximum of 0, and neither is refused. The request itself can be refused with `actor_invalid` (the Member is not active), `reason_invalid` (not one trimmed text of 1 to 1000 characters), `expected_version_invalid` and `changes_invalid`.

## What a change does

A change is a new version. The engine reads the version in force when it needs a number, and a cycle keeps the version it opened under.

| `applies`            | Starts to count                                                                                                                          |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `at_once`            | At the next read. For the monthly cap, the cycle blocker answers `monthly_cap_reached` at once and a running cycle keeps its pinned cap. |
| `next_cycle`         | In the next cycle that opens. A cycle that is running keeps the caps and numbers it opened with.                                         |
| `next_sweep`         | At the next visit of the five-minute sweep.                                                                                              |
| `next_scan`          | At the next Role Brain suggestion scan.                                                                                                  |
| `next_learning_run`  | In the next learning run.                                                                                                                |
| `next_utc_day`       | When the next UTC day's market refresh row is created. A day that has started keeps the numbers it was created with.                     |
| `next_tracking_pass` | At the next market tracking pass.                                                                                                        |
| `next_recompute`     | At the next daily evaluation of each market company, so up to 24 hours later. Nothing recomputes sooner.                                 |

Target list builds, Member company checks and the cycle blocker read the current version, not a cycle's.

Lowering the monthly cap below what a Role has spent this month does not raise an error anywhere. The blocker refuses new cycles at once, the sweep writes the `monthly_cap_reached` pause within one visit, and `roles_over_monthly_cap` says how many switched-on Roles are over the new cap. A cycle that is already running can still spend up to the caps it opened with. Raising the cap clears the pause at the next sweep.

## Local steps (approval: none, local disposable)

1. Run `pnpm local:setup`. The database holds the seeded version 1 and no change.
2. Read: `DIRECT_URL=<local owner url> pnpm autonomous-sourcing:policy show --environment local`. The owner URL must be `127.0.0.1:54322`.
3. Change: `printf '%s' "<why>" > reason.txt`, then `pnpm --silent autonomous-sourcing:policy set --environment local --expected-version 1 --actor-member-id <active local Member id> --reason-file reason.txt --changes '{"profiles_per_company": 20}'`. The first run prints `changed`; the same command again prints `unchanged`; a stale `--expected-version` with other values prints `version_conflict`; a value outside its limits prints `invalid_request` with the limits.
4. The race proof is `pnpm test:autonomous-sourcing-target-list-concurrency`, which runs the double set and the cycle against a set. The restore proof is `pnpm backup:recovery:smoke`.
5. Afterwards run `pnpm local:setup`. A version is immutable, so a reset is the only way back to version 1 on a local database.

The local trial (`pnpm local:autonomous-sourcing:trial`) writes its four caps through the same door.

## Hosted steps (approval: EXPLICIT each)

| #   | Step                                                                                                                                                                                                                                                            | Approval              |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| 0   | The change is released through the normal staging-to-production release, and the schema head is `20261124072003` or later (`/api/ready`), because `show` decodes exactly the settings the catalogue lists, and the head before it does not have the newest one. | Release approval      |
| 1   | Staging rehearsal from a protected operator shell: `show`, then `set` for the change, then `show` again. Verify the project ref and the deployed Git SHA first.                                                                                                 | EXPLICIT each         |
| 2   | Production read: dispatch the workflow with `action=show`.                                                                                                                                                                                                      | EXPLICIT at that time |
| 3   | Production change: dispatch the workflow with `action=set`, the version the read printed, the Member, the changes and the reason. Then dispatch `action=show` and compare.                                                                                      | EXPLICIT              |

Staging config names: `SUPABASE_PROJECT_REF`, `STAGING_SUPABASE_PROJECT_REF`, `PRODUCTION_SUPABASE_PROJECT_REF`, `SUPABASE_REGION`, `DIRECT_URL`. The refs must differ and `SUPABASE_PROJECT_REF` must equal the staging ref.

Production, every action:

`gh workflow run autonomous-sourcing-policy-production.yml --ref production-release -f action=<show|set> -f expected_version=<n> -f actor_member_id=<uuid> -f changes_json='<json object>' -f reason='<text>' -f confirm_production_project_ref='<production-project-ref>'` (approval: EXPLICIT, hosted workflow dispatch)

`expected_version`, `actor_member_id`, `changes_json` and `reason` are read only for `set`. The workflow runs in the `production` environment and checks the branch and SHA, the repository, that the production and staging refs are 20-character values and distinct, that `SUPABASE_PROJECT_REF` equals production, that the typed ref equals production, and region `us-east-1`. Only then does it run `show` or `set`. Every input reaches the shell as an environment variable, never as script text. The workflow writes the reason to a temporary file that it removes on exit, passes only the file's path, and runs pnpm with `--silent`, so the Actions log never holds the reason.

Inputs and the Actions log are visible to everyone who can read the run. The reason names no person and holds no personal data. The changes are numbers and, for the rules, the rules document. The Member is named by id, never by email.

## Verification

- The command printed an outcome line and, for `changed`, a `version` one above the one you read.
- A second `show` lists the new value with the new version and, in `history`, one line naming the version, the Member id and the keys.
- `roles_over_monthly_cap` is 0, or you know why it is not.
- A cycle that opens after the change names the new version id in its `policy_version_id`, and the next UTC day's market refresh row copies the new market numbers. Do not wait for either before recording the change.

## After a restore

`app.autonomous_sourcing_policy_changes` is exported and `app.autonomous_sourcing_policy_versions` is migration-recreated, so a restore brings every change back and the restore writes each version again from its change row, with the same id, number and values. Cycles that pinned a version keep pointing at it. Nothing is re-seeded and nothing needs to be run again.

Run `show` after a restore. The version and the history must be those you recorded. If a change row exists without its version row, the current policy refuses to answer (SQLSTATE `55000`) and every door that reads it fails closed until the restore is repeated or reviewed; do not insert the missing version by hand.

## Rollback

A change is never undone and a version is never edited. To go back, `set` the earlier values as a new change with a reason that says so. The history keeps both. A cycle that opened under the change keeps its numbers until it ends.

Stopping the engine is not a settings change: switch the Role off, or use the gates in `suppression-or-unintended-send.md`.

## Evidence to record

Environment, the command or workflow run id, the outcome line, the version before and after, the changed keys, `roles_over_monthly_cap`, the deployed SHA and the schema head. The reason is in the audit row (`autonomous_sourcing.policy_changed`) and is not copied anywhere else. No Member email, ref or URL.

## Drift notes

- unverified: no hosted environment has run these commands or the workflow. Check the hosted schema head and the `production` environment before the first dispatch.
- The Beta home page does not show the settings yet. Until it does, `show` is the only read.
- One number the engine still holds as a constant is not a setting: the minimum citations of a learning line (3), because the active learning prompt states it in words. `low_approval_cycle_count` (1 to 10, default 2) is how many low-approval cycles in a row pause a Role, and the sweep reads it from the next visit. `learning_examples_max` stops at 10, the number of examples the active learning prompt's output schema accepts, and a larger number is refused with `above_maximum`. `learning_lines_max` goes to 50 because it caps a Role's whole list, Members' lines and the agent's; the agent adds at most the smaller of the setting less the Members' lines and 15 per run.
- Narrowing a limit (a higher minimum or a lower maximum) is not a settings change. The change table's check reads the limits and a restore checks every stored row again, so a limit may only be narrowed by a reviewed migration that first deals with the rows already written.
- A policy column added by a later ticket makes every `set` refuse with `unknown_setting` or `missing_setting` until its limits are added to `packages/domain/src/autonomous-sourcing/policy.ts` and to `private.autonomous_sourcing_policy_limits`; `scripts/database/autonomous-sourcing-policy-catalogue.test.ts` fails first.

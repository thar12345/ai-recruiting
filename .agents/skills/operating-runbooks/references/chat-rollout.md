# Runbook: Chat rollout

Mixed. Local steps are local-disposable. `staging` is hosted: read `guardrails.md` first and stop for approval. `production` runs only through `chat-rollout-production.yml`; a local shell cannot satisfy its guard.

Contents: trigger, commands, local steps, hosted steps, verification, rollback, evidence, drift.

## Trigger

The rollout has two phases, and what the switches do depends on which web release is live.

**Phase 1: the release that has the switches but not the removal change.** A Member should see the chat shell (`/chat`), or should stop seeing it. There are two switches, both read by the same door (`private.load_chat_pilot_enrollment`):

- **Pilot:** one row per Member in `app.chat_pilot_members`. It has no UI.
- **Everyone:** the one-row `app.chat_rollout_policy`. While `everyone_since` is null (the seeded state, and what a missing row means) only pilot Members get the chat. When an operator turns it on, every active Member does.

A Member who gets the chat lands on `/chat` after sign-in, and the Sourcing tab of a Role shows "Continue the chat about this Role" or "Start a chat about this Role" and Calibration, with no composer and no thread list. Every other Member keeps today's pages, with the old Sourcing tab, and gets the not-found page at `/chat`. A failed read lands on `/roles`, and every chat boundary fails closed.

**Phase 2: the release that has the removal change (PR B of PRO-591).** The web no longer reads the pilot or the rollout policy. Every active Member lands on `/chat`, Chat is in the navigation, the Sourcing tab is the landing with Calibration, and the old Sourcing tab, its composer and its status and cards routes are gone. The commands below still change rows, and `private.load_chat_pilot_enrollment` still answers, but nothing in the web or the worker reads them, so enrolling, withdrawing, `--everyone` and `--pilot-only` have no effect on what a Member sees. The tables, the door and the commands stay until a later change removes them.

## Commands in the tree

| Command                                                                                                            | Source                                    | Effect                                                                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------------------------------------------------ | ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm members:chat-pilot --email <google-email> --environment <local\|staging\|production> <--enroll\|--withdraw>` | `scripts/members/chat-pilot.ts`           | Normalizes the email and calls `private.set_chat_pilot_enrollment` as `provena_migrator` in one transaction. Prints `Chat pilot enrollment: <outcome> member=<id>`. Never prints the email. `production` works only with the production guard of `loadMemberBootstrapConfig` (below).                |
| `pnpm members:chat-rollout --environment <local\|staging\|production> <--everyone\|--pilot-only>`                  | `scripts/members/chat-rollout.ts`         | Calls `private.set_chat_rollout` as `provena_migrator` in one transaction. Prints `Chat rollout: <outcome>`. The change takes effect at once and needs no deploy.                                                                                                                                    |
| `pnpm db:sourcing-counts --environment <local\|staging\|production> [--write <file>] [--compare <file>]`           | `scripts/database/sourcing-row-counts.ts` | Counts a fixed list of tables in one read-only transaction as `provena_migrator`. Prints `table=<name> rows=<n>` lines and nothing else. `--write` saves the counts, `--compare` exits 1 and prints `drop table=<name> before=<n> after=<m>` when a strict table has fewer rows than the saved file. |
| `.github/workflows/chat-rollout-production.yml`                                                                    | `.github/workflows/`                      | The only production path (below).                                                                                                                                                                                                                                                                    |
| `pnpm local:ai:prompts -- activate <agent_chat_turn prompt id> --confirm-reviewed-local`                           | `scripts/local/ai-prompts.ts`             | Local only. Activates the reviewed `agent_chat_turn` prompt so a turn can start. The hosted prompt is activated by its own reviewed migration, not by enrollment or by this workflow.                                                                                                                |

Everything from here to "Evidence to record" describes phase 1 unless it says otherwise. In phase 2 the commands still print the same outcomes but change nothing a Member sees; only `db:sourcing-counts` and `action=counts` stay useful.

Pilot outcomes: `enrolled`, `already_enrolled`, `withdrawn`, `not_enrolled` exit 0. `member_not_found`, `member_inactive` and `invalid_request` exit 1. A revoked Member cannot be enrolled but can be withdrawn. Each real change writes an `app.audit_events` row (`member.chat_pilot_enrolled` or `member.chat_pilot_withdrawn`, actor `system`) with the Member id and no email.

Rollout outcomes: `everyone_enabled`, `already_everyone`, `pilot_only`, `already_pilot_only` exit 0, `invalid_request` exits 1. Each real change writes an audit row (`chat.rollout_everyone_enabled` or `chat.rollout_everyone_disabled`, actor `system`, `{"everyone": <bool>}`).

Strict counts (they must not drop): the old chat tables (`strategies`, `strategy_versions`, `strategy_criteria`, `strategy_approvals`, `sourcing_chat_turns`, `sourcing_strategy_analysis_suggestions`), runs and results, imports, decisions, Candidacies and their events, people and snapshots, messages, drafts and replies, the training lineage tables, the agent chat tables (`agent_conversations`, `agent_turns`, `agent_messages`, `agent_sourcing_briefs`, `agent_tool_calls`, `agent_proposed_actions`, `agent_job_watches`) and `audit_events`. Reported only, because they can shrink on purpose: `conversations`, `feedback_events`, `ai_runs`, `chat_pilot_members` (a withdrawal deletes a row) and `chat_rollout_policy`. The list is `strictTables` in the script.

## Local steps (approval: none, local disposable)

1. Run `pnpm local:setup`, then `pnpm local:members:configure` and `pnpm local:members:sync` for a Member to enroll. `pnpm local:setup` also resets the policy row to pilot only.
2. Enroll: `pnpm members:chat-pilot --email <local member email> --environment local --enroll`. The owner URL must be `127.0.0.1:54322`.
3. Everyone: `pnpm members:chat-rollout --environment local --everyone`; back: `--pilot-only`.
4. Counts around a change: `pnpm db:sourcing-counts --environment local --write <file>`, make the change, then `pnpm db:sourcing-counts --environment local --compare <file>`.
5. To try a real model turn locally, with the owner's approval and at most three turns: `pnpm local:ai:prompts -- preview`, then the `activate` command above. Without an active prompt `/chat` renders but a turn answers `prompt_unavailable`.
6. Before browser or integration suites run `pnpm local:setup` again. An enrolled or active Member makes the zero-Member suites refuse, and `pnpm local:setup` clears both the enrollment and the switch.

## Hosted steps (approval: EXPLICIT each)

Order of the rollout:

| #   | Step                                                                                                                                                                                                                                | Approval              |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| 0   | The change is released through the normal staging-to-production release, the schema head is `20261116101100` or later (`/api/ready`), and the hosted `agent_chat_turn` prompt is active.                                            | Release approval      |
| 1   | Staging rehearsal: `pnpm db:sourcing-counts --environment staging --write <file>`, `pnpm members:chat-pilot --email <owner-named> --environment staging --enroll`, check the landing and the Sourcing tab, then `--compare <file>`. | EXPLICIT each         |
| 2   | Production pilot: the owner sets the `production` environment secret `CHAT_PILOT_MEMBER_EMAILS` (one email per line) to the named Members, then dispatches the workflow with `action=enroll`.                                       | EXPLICIT at that time |
| 3   | Everyone: staging `pnpm members:chat-rollout --environment staging --everyone`, check, then production `action=everyone`. Record the date.                                                                                          | EXPLICIT each         |
| 4   | Rollback while phase 1 is live: `action=pilot_only`, or `action=withdraw` for the Members in the secret. Chats are kept. This does nothing once step 5 has been released (see Rollback).                                            | EXPLICIT              |
| 5   | Removal of the old Sourcing tab and of the web's pilot check, no sooner than 14 days after step 3: `action=counts`, merge the removal change, release, `action=counts`, then compare the two. This is the start of phase 2.         | EXPLICIT owner go     |

Staging commands run from a protected operator shell. Verify the exact Supabase project ref, application origin and deployed Git SHA first. Config names: `SUPABASE_PROJECT_REF`, `STAGING_SUPABASE_PROJECT_REF`, `PRODUCTION_SUPABASE_PROJECT_REF`, `SUPABASE_REGION`, `DIRECT_URL`. The refs must differ and `SUPABASE_PROJECT_REF` must equal the staging ref.

Production, every action:

`gh workflow run chat-rollout-production.yml --ref production-release -f action=<counts|enroll|withdraw|everyone|pilot_only> -f confirm_production_project_ref='<production-project-ref>'` (approval: EXPLICIT, hosted workflow dispatch)

The workflow runs in the `production` environment and checks the branch and SHA, the repository, that the production and staging refs are 20-character values and distinct, that `SUPABASE_PROJECT_REF` equals production, that the typed ref equals production, and region `us-east-1`. Only then does it run one of:

- `counts`: prints the row counts.
- `enroll` or `withdraw`: counts and saves them, runs `pnpm members:chat-pilot` once for each line of the secret `CHAT_PILOT_MEMBER_EMAILS`, then counts again and compares. An empty secret fails the run.
- `everyone` or `pilot_only`: counts and saves them, runs `pnpm members:chat-rollout`, then counts again and compares.

Emails come only from the secret, never from a workflow input, because inputs are visible. The log carries outcome lines with Member ids and counts, never an email.

## Verification

The commands printed their outcome lines and the compare step printed `No strict table has fewer rows`.

Phase 1: sign in as a Member who gets the chat: they land on `/chat`, and the Sourcing tab of a Role shows the landing. A Member who does not get it lands on `/roles`, `/chat` shows the not-found page, and the Sourcing tab is unchanged. A failed read lands on `/roles`, and the Sourcing tab shows the unavailable card, never the old composer.

Phase 2: sign in as any active Member: they land on `/chat`, Chat is in the navigation, and the Sourcing tab of a Role shows the landing with Calibration. A failed chat lookup on the Sourcing tab still shows the landing, with the link that starts a chat. An inactive Member is refused by the ordinary sign-in check, not by the rollout.

## After a restore

`app.chat_rollout_policy` is recreated by its migration and is not part of a backup, because the seeded row would collide with a restored one. A restored database therefore starts pilot only. The pilot rows in `app.chat_pilot_members` are backed up.

Phase 1: pilot only fails closed. If the chat had been switched to everyone, run `action=everyone` (or `pnpm members:chat-rollout --environment <env> --everyone`) again and record the new date.

Phase 2: nothing to do. The web does not read the policy, so every active Member keeps the chat after a restore.

## Rollback

Phase 1 (the removal change is not released):

- One Member: `--withdraw` (or `action=withdraw`). The Member lands on `/roles` again and the old Sourcing tab is back at once.
- Everyone: `--pilot-only` (or `action=pilot_only`). Pilot Members keep the chat.

Phase 2 (the removal change is released): `--withdraw`, `--pilot-only`, `action=withdraw` and `action=pilot_only` have no web effect, because the web does not read them, and the old Sourcing tab is not behind them. To go back, revert the removal change in code and release it through the normal staging-to-production release; the web then reads the pilot and policy rows again, so check the rows (`action=counts`, or a read of `app.chat_pilot_members` and `app.chat_rollout_policy`) and set them first.

Chats, turns, messages and the old Sourcing threads are kept in both phases, and a Member who gets the chat again sees them again. The table and doors are additive, so a code rollback needs no database change.

## Evidence to record

Environment, each outcome line (Member ids only), the row counts before and after and the compare line, deployed SHA, schema head, the date of the switch to everyone, and the landing result for one Member who gets the chat and, in phase 1, one who does not. No email addresses, refs or URLs.

## Drift notes

- unverified: the hosted `agent_chat_turn` prompt state cannot be read from the tree; check `app.ai_prompt_versions` through an approved read before step 0.
- `scripts/database/sourcing-row-counts.ts` lists tables by name. A new table that the chat or the old tab writes belongs in `strictTables` and in the row-count block of `supabase/tests/298_chat_rollout.test.sql`; a test keeps the two lists equal.

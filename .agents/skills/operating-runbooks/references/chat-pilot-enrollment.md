# Runbook: Chat pilot enrollment

Mixed. Local steps are local-disposable. `staging` is hosted: read `guardrails.md` first and stop for approval. `production` is refused by the script until the separately approved change that starts the pilot adds a protected workflow.

Contents: trigger, commands, local steps, hosted steps, verification, rollback, evidence, drift.

## Trigger

A Member should see the chat shell (`/chat`), or should stop seeing it. Enrollment is per Member and has no UI. An enrolled Member lands on `/chat` after sign-in and may use the chat routes; every other Member lands on `/roles` and gets the not-found page at `/chat`.

## Commands in the tree

| Command                                                                                                | Source                          | Effect                                                                                                                                                                                                                              |
| ------------------------------------------------------------------------------------------------------ | ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm members:chat-pilot --email <google-email> --environment <local\|staging> <--enroll\|--withdraw>` | `scripts/members/chat-pilot.ts` | Normalizes the email and calls `private.set_chat_pilot_enrollment` as `provena_migrator` in one transaction. Prints `Chat pilot enrollment: <outcome> member=<id>`. Never prints the email. `production` is a usage error (exit 2). |
| `pnpm local:ai:prompts -- activate <agent_chat_turn prompt id> --confirm-reviewed-local`               | `scripts/local/ai-prompts.ts`   | Local only. Activates the reviewed `agent_chat_turn` prompt so a turn can start. The hosted prompt is activated by the pilot-start change, not by enrollment.                                                                       |

Outcomes: `enrolled`, `already_enrolled`, `withdrawn`, `not_enrolled` exit 0. `member_not_found`, `member_inactive` and `invalid_request` exit 1 with the same line on stderr. A revoked Member cannot be enrolled but can be withdrawn. Each real change writes an `app.audit_events` row (`member.chat_pilot_enrolled` or `member.chat_pilot_withdrawn`, actor `system`) that holds the Member id and no email.

## Local steps (approval: none, local disposable)

1. Run `pnpm local:setup`, then `pnpm local:members:configure` and `pnpm local:members:sync` for a Member to enroll.
2. Enroll: `pnpm members:chat-pilot --email <local member email> --environment local --enroll`. The owner URL must be `127.0.0.1:54322`.
3. To try a real model turn locally, with the owner's approval and at most three turns: `pnpm local:ai:prompts -- preview`, then the `activate` command above. Without an active prompt `/chat` renders but a turn answers `prompt_unavailable`.
4. Before browser or integration suites run `pnpm local:setup` again. An enrolled or active Member makes the zero-Member suites refuse, and `pnpm local:setup` clears both.

## Hosted steps (approval: EXPLICIT each)

Staging:

1. Verify the exact Supabase project ref, application origin and deployed Git SHA, and that the schema head is `20261113140000` or later (`/api/ready`). Config names: `SUPABASE_PROJECT_REF`, `STAGING_SUPABASE_PROJECT_REF`, `PRODUCTION_SUPABASE_PROJECT_REF`, `SUPABASE_REGION`, `DIRECT_URL`.
2. Run `pnpm members:chat-pilot --email <google-email> --environment staging --enroll` from a protected operator shell. The refs must differ and `SUPABASE_PROJECT_REF` must equal the staging ref.

Production: not available here. The pilot-start change adds a `workflow_dispatch` workflow modelled on `bootstrap-production-member.yml` and activates the `agent_chat_turn` prompt through a reviewed migration. Until then nobody is enrolled in production and `/chat` answers not found for everyone.

## Verification

The command printed its outcome line. Sign in as the Member: an enrolled Member lands on `/chat`, a Member who is not enrolled lands on `/roles` and `/chat` shows the not-found page. A failed pilot read lands on `/roles` too, and `/chat` itself fails closed.

## Rollback

Withdraw: `pnpm members:chat-pilot --email <google-email> --environment <local|staging> --withdraw`. The Member lands on `/roles` again. Chats, turns and messages are kept, and a re-enrolled Member sees them again. The table is additive, so a code rollback needs no database change.

## Evidence to record

Environment, command outcome line (Member id only), deployed SHA, schema head, and the landing result for one enrolled and one not enrolled synthetic Member. No email addresses, refs or URLs.

## Drift notes

- unverified: the hosted staging prompt state cannot be read from the tree; check `app.ai_prompt_versions` through an approved read before relying on a real turn.

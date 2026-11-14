# Runbook: Member bootstrap and hosted Auth activation

Mixed. Local steps are local-disposable. `staging` and `production` are hosted: read `guardrails.md` first and stop for approval. The Member allowlist is the admission gate: Google sign-in succeeds only for an active Member, and the web runtime holds no service-role credential.

Contents: trigger, commands, local steps, hosted steps, Auth activation checklist, verification, rollback, evidence, drift.

## Trigger

The first Member of an environment must be admitted, a developer needs local Members, or a hosted environment is being opened to sign-in.

## Commands in the tree

| Command                                                                                    | Source                             | Effect                                                                                                                                |
| ------------------------------------------------------------------------------------------ | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm members:bootstrap --email <google-email> --environment <local\|staging\|production>` | `scripts/members/bootstrap.ts`     | Normalizes the email and calls `private.bootstrap_member` as `provena_migrator` in one transaction. Exactly four arguments.           |
| `pnpm local:members:configure`                                                             | `scripts/members/local-members.ts` | Prompts for exactly three distinct Google emails, writes `.provena-local-members.json` (mode `0600`, git-ignored), then synchronizes. |
| `pnpm local:members:sync`                                                                  | same                               | Activates the configured local Members. Also runs from `pnpm dev:web`. If the file is missing it changes nothing.                     |
| `pnpm local:members:require-empty`                                                         | same                               | Read-only preflight: passes only when there are zero active Members. Many `pnpm test:*` scripts and `pnpm test:e2e` run it first.     |
| `bootstrap-production-member.yml`                                                          | `.github/workflows/`               | The only production path (below).                                                                                                     |

Success text: `Member allowlist bootstrap completed.` Failure text: `Member allowlist bootstrap failed.` (exit 1) or usage (exit 2). Neither echoes the email.

## Local steps (approval: none, local disposable)

1. Run `pnpm local:setup` for a prepared stack, then `pnpm local:members:configure`; answer the three prompts with real addresses you control. Never commit the file.
2. Use `pnpm local:members:sync` to re-apply after a reset.
3. Before browser or integration suites, run `pnpm local:members:require-empty`. If it prints `Local tests require zero active Members. Run pnpm local:setup, then retry.`, run `pnpm local:setup`; do not edit Members. Ordering rules for `test:integration` and `test:e2e` are in `AGENTS.md`.
4. Local bootstrap by hand: `pnpm members:bootstrap --email <google-email> --environment local`. The owner URL must be `127.0.0.1:54322`. An active local Member makes the zero-Member suites refuse, so run `pnpm local:setup` before them.

## Hosted steps (approval: EXPLICIT each)

Staging:

1. Verify the exact Supabase project ref, application origin, deployed Git SHA, Auth migration head, web readiness and the protected-environment approval. Config names: `SUPABASE_PROJECT_REF`, `STAGING_SUPABASE_PROJECT_REF`, `PRODUCTION_SUPABASE_PROJECT_REF`, `SUPABASE_REGION`, `DIRECT_URL`.
2. Run `pnpm members:bootstrap --email <google-email> --environment staging` from a protected operator shell. The refs must differ and `SUPABASE_PROJECT_REF` must equal the staging ref (`loadMemberBootstrapConfig`).

Production:

1. Set the intended first Member email as the `BOOTSTRAP_MEMBER_EMAIL` secret in the `production` GitHub environment.
2. Dispatch `bootstrap-production-member.yml` from branch `production-release` and type the exact production project ref into `confirm_production_project_ref`. (approval: EXPLICIT, hosted workflow dispatch)
   `gh workflow run bootstrap-production-member.yml --ref production-release -f confirm_production_project_ref='<production-project-ref>'`
   The workflow checks the branch and SHA, the repository, that production and staging refs are 20-character values and distinct, that `SUPABASE_PROJECT_REF` equals production, that the typed ref equals production, and region `us-east-1`; only then does it run the command with the TLS owner connection.
3. Remove the temporary `BOOTSTRAP_MEMBER_EMAIL` secret after a successful run.

## Hosted Auth activation checklist (separately approved change window, staging first)

1. Bootstrap the first Member (above). Record only the command result and target evidence, never the email or URL.
2. In the environment's own Google OAuth client, set the sole authorized redirect URI to the target Supabase `/auth/v1/callback`. No wildcard, no production client in staging, no scope beyond identity, profile and email.
3. In the same verified Supabase target set the site origin and the exact app `/auth/callback` redirect allow entry (`apps/web/src/app/auth/callback`), register the Before User Created hook (`supabase/migrations/20260830094041_activate_auth_member_admission.sql`), then enable Google as the only external provider.
4. With synthetic accounts prove: an allowed login lands on `/roles` (or on `/chat` for a Member enrolled in the chat pilot, see `chat-pilot-enrollment.md`), an absent or revoked Member sees only the generic denial, logout clears access, and revocation blocks the next protected request. Recheck `/api/health` and `/api/ready`.
5. Record approver, target, SHA, provider and hook state, redirect results and the rollback decision. Production repeats this under its own approval and its own client; staging evidence is not production authority.

Abort on any target mismatch, alternate provider, wildcard redirect, hook or grant failure, Member ambiguity, non-generic denial or unguarded product response. To stop new sessions, disable the Google provider first, keep the additive schema and Member history, and forward-fix. Never weaken or bypass the allowlist. Revoking active sessions needs a separately reviewed Admin-credential boundary.

## Verification

The command printed its completion line; a synthetic allowed account signs in and an unlisted one gets the generic denial.

## Rollback

Disable the Google provider (hosted) or run `pnpm local:setup` (local). Membership history is kept; deactivate a Member through the product, not with SQL.

## Evidence to record

Environment, command outcome, workflow run id, deployed SHA, Auth migration head, results of the four synthetic checks. No email addresses, refs or URLs.

## Drift notes

- changed: the old doc called the Auth activation "not executed". Treat it as a checklist, not a record of any environment's state.
- unverified: the Google console and Supabase Auth settings cannot be read from the tree; confirm them in the consoles.

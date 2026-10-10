# Runbook: staging ready-pool admission

Hosted (staging only). Read `guardrails.md` first. Command: `pnpm outreach:admit-staging-ready-pool` (`scripts/outreach/admit-staging-ready-pool.ts`). There is no production mode and no preview mode. The deleted operations document had no section for this command, so this procedure is derived from the script and its tests.

## Trigger

A staging acceptance run needs exactly three surfaced candidates on one Role moved to CPL-approved, so the ready pool is populated without hand-editing candidacy rows.

## Preconditions

- Explicit approval naming the Role, the acting Member and the three candidacies by id (identifiers only).
- Environment variables, from the protected `staging` environment: `DIRECT_URL` (owner URL: port 5432, `sslmode` of `require`, `verify-ca` or `verify-full`, host or pooler user carrying the staging ref), `STAGING_SUPABASE_PROJECT_REF`, `PRODUCTION_SUPABASE_PROJECT_REF` (they must differ), `SUPABASE_PROJECT_REF` equal to the staging ref, `SUPABASE_REGION=us-east-1`.
- The Role is `active`, its Company is `active`, and the acting Member is `active`.
- All three candidacies belong to that Role, are distinct, and are in pipeline state `surfaced` or `cpl_approved`.
- The Role has no other approved candidacy. The postcondition requires exactly three `cpl_approved` candidacies on the Role in total, all of them the three selected. Any other approved candidacy makes the command fail and roll back.

## Command (all 14 arguments, no others, each flag once except `--candidacy-id` three times)

```
pnpm outreach:admit-staging-ready-pool \
  --environment staging \
  --confirm-staging-project-ref <staging-project-ref> \
  --role-id <uuid> \
  --actor-member-id <uuid> \
  --candidacy-id <uuid> --candidacy-id <uuid> --candidacy-id <uuid>
```

`--confirm-staging-project-ref` is a typed re-statement of the staging ref and must equal `STAGING_SUPABASE_PROJECT_REF`. Read the real value from the staging environment config at run time and never paste it in a report.

## Steps

1. Verify the target (`guardrails.md`, Target verification): the two refs differ, `SUPABASE_PROJECT_REF` is the staging ref, the owner URL matches it. (approval: none, local reasoning on config names only)
2. Rehearse locally. The proof of the transition, replay and failure paths is the disposable-local verifier (it uses a fake ref): (approval: none, local disposable; needs the local stack and `pnpm local:setup` first)
   `pnpm test:staging-ready-pool-admission-concurrency --confirm-disposable-local`
   Parser and guard unit tests: `scripts/outreach/admit-staging-ready-pool.test.ts`.
3. Ask for approval with the exact command above, placeholders resolved by the operator. (approval: EXPLICIT, hosted write)
4. Run it. In one transaction as `provena_migrator` with a 2-second lock timeout and 10-second statement timeout, it locks `app.candidacies`, validates scope, then moves each `surfaced` candidacy to `cpl_approved` through `private.transition_candidate` as the Member, with a deterministic replay source id so a rerun is idempotent. (approval: EXPLICIT)
5. Read the one-line result: `Staging ready-pool admission completed: 3 approved (<n> transitioned, <m> already approved).` Exit 0 is success. `Staging ready-pool admission failed.` (exit 1) is the only failure text and discloses no input. Usage errors exit 2.

## Verification

Result line shows three approved. A rerun reports `0 transitioned, 3 already approved`. The Role's ready pool shows exactly the three expected candidacies in the product.

## Rollback

The command is atomic: a failure changes nothing. A completed admission is a normal candidate state transition recorded in candidate state events; do not delete them. To reverse an admission, use the product transition controls with their own approval, not table edits.

## Evidence to record

Role id, acting Member id, the three candidacy ids, transitioned and already-approved counts, run time, approver. No Candidate names or contact data.

## Drift notes

- none removed. The script supports staging only; the production environment is not a valid `--environment` value and there is no `--dry-run`.

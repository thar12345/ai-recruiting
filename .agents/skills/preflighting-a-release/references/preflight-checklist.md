# Preflight checklist

Commands and pass rules for the numbered checks in `SKILL.md`. Every command here only reads. Replace `<owner>/<repo>` with the slug from `git remote get-url origin`. Replace `<sha>` with the resolved 40-character SHA.

## Contents

- [Tools and limits](#tools-and-limits)
- [1. SHA is the main tip](#1-sha-is-the-main-tip)
- [2. Exact-SHA CI and Database](#2-exact-sha-ci-and-database)
- [3. Staging proof for production](#3-staging-proof-for-production)
- [4. Schema contract](#4-schema-contract)
- [5. Serving window and bridges](#5-serving-window-and-bridges)
- [6. Inngest registry inventory](#6-inngest-registry-inventory)
- [7. Environment names and gates](#7-environment-names-and-gates)
- [8. Workflow contract tests](#8-workflow-contract-tests)
- [9. Hosted boundary](#9-hosted-boundary)
- [10. Backup recency](#10-backup-recency)
- [11. Release contents](#11-release-contents)
- [12. Maintenance prerequisites](#12-maintenance-prerequisites)
- [13 and 14. Rollback and approvals](#13-and-14-rollback-and-approvals)
- [Dispatch text](#dispatch-text)

## Tools and limits

Use whichever works and never invent a result.

- `gh api` works when `gh` is authenticated. Some calls need admin read on the repository (branch protection, environments). A 403 or 404 there means unverified, not failed.
- GitHub MCP tools can answer the same questions: `actions_list` and `actions_get` for runs, `list_commits` and `get_commit` for commits, `list_pull_requests` for open PRs, `get_file_contents` for a file at a ref. Load each tool's schema with a tool search before calling it, and read the schema for the exact filter names.
- `git fetch origin main production-release` only updates remote-tracking refs. It is the one local write this skill allows. If it is not acceptable, use the file-contents tool.
- `scripts/codex/ci-status.sh PR_NUMBER` reads the `ci.yml` and `database.yml` runs for a PR head with `event=pull_request`. Exit 0 means both succeeded, 1 means a completed run was not successful, 2 means pending, missing or the head changed, 3 means the check could not be done. It does not answer for a SHA on `main`. Use it only for the production release-request PR.
- Do not call Vercel, Supabase or Inngest tools. The workflow checks those platforms itself, before it changes anything.

## 1. SHA is the main tip

Required by: `deploy-staging.yml`, step "Verify main checkout before preparation"; `deploy-production.yml`, step "Authorize staged production release".

```sh
git ls-remote origin refs/heads/main
```

Pass: the output equals `<sha>`. For staging, a dispatch of `main` releases the tip at dispatch time, so any later merge changes what ships. Fail: report the new tip and mark the report stale.

## 2. Exact-SHA CI and Database

Required by: `deploy-staging.yml`, step "Verify exact main CI and Database results". Production gets its proof through check 3, which depends on staging having passed this gate.

```sh
gh api "repos/<owner>/<repo>/actions/runs?head_sha=<sha>&per_page=100" \
  --jq '[.workflow_runs[] | select(.head_branch == "main"
    and (.event == "push" or .event == "workflow_dispatch"))
    | {id, name, event, status, conclusion, created_at}]'
```

Pass rule, copied from the workflow: for each of the names `CI` and `Database`, take the latest `push` run. If there is none, take the latest `workflow_dispatch` run. It must be `completed` with `success`. The workflow polls up to 120 times at 10 second intervals. It stops at once when a completed run is not successful.

Report both run ids and conclusions. `in_progress` or a missing run is not a pass: say pending. The nightly `regression.yml` is not part of this gate. Mention its latest state only as context.

## 3. Staging proof for production

Required by: `deploy-production.yml`, step "Authorize staged production release".

```sh
gh api "repos/<owner>/<repo>/deployments?sha=<sha>&environment=staging&per_page=100" --jq '.[].id'
gh api "repos/<owner>/<repo>/deployments/<deployment-id>/statuses?per_page=100" \
  --jq 'any(.[]; .state == "success")'
```

Pass: at least one staging deployment for the SHA has a `success` status. The workflow accepts any success status, including an older run. Also read the latest `deploy-staging.yml` run for the SHA and report its conclusion. A later failed run means staging may now be in another state. The production workflow also requires the production and staging Supabase project refs to differ. Check only that both variable names exist (check 7). Never print the values.

## 4. Schema contract

Required by: the step "Read checked schema contract" in both deploy workflows, and `scripts/database/verify-schema-revision.ts`.

```sh
pnpm lint:schema-compatibility
grep -n "SCHEMA_REVISION" packages/database/src/schema-compatibility.ts
ls supabase/migrations | tail -1
```

The lint is read-only. It needs installed dependencies. If they are missing, read the file by hand and say the lint did not run.

Pass: the newest migration file version equals `MAX_SCHEMA_REVISION`. Every floor (`MINIMUM_RUNTIME_SCHEMA_REVISION`, `WEB_MIN_SCHEMA_REVISION`, `WORKER_MIN_SCHEMA_REVISION`, `MIN_SCHEMA_REVISION`) is a version that exists in `supabase/migrations`. Each floor is at most the head. The workflow also needs every value to be 14 digits and `minimumRuntime <= head`.

Also confirm `git status --short supabase packages/database` is empty. The hosted provisioner refuses uncommitted migration inputs.

## 5. Serving window and bridges

Required by: the steps "Preflight serving web deployment compatibility" and "Preflight serving workflow deployment compatibility", then `verifyHostedReleaseCompatibility` in `scripts/database/provision-hosted-database.ts`.

### Find the last released SHA

Staging:

```sh
gh api "repos/<owner>/<repo>/actions/workflows/deploy-staging.yml/runs?per_page=30" \
  --jq '[.workflow_runs[] | select(.conclusion == "success")][0] | {id, head_sha, created_at}'
```

Production: the same call with `deploy-production.yml`. Its `head_sha` is the release-branch commit. Read the released SHA from the request file at that commit:

```sh
git show <release-branch-commit>:infrastructure/vercel/production-release.json | jq -r .releaseSha
```

The serving deployment can differ from the last successful run after a manual rollback, a hotfix or a maintenance deployment. The workflow reads the real serving readiness before it touches the database and fails closed. A wrong guess here shows up as an early failed step, not as damage. Say so in the report.

### Compare constants

```sh
for rev in <last-sha> <sha>; do
  echo "== $rev"
  git show "$rev:packages/database/src/schema-compatibility.ts" | grep -E "export const .*_REVISION"
done
git diff --name-status <last-sha> <sha> -- supabase/migrations
```

Rules read from the workflow and provisioner:

- The serving window is `[last WEB_MIN, last MAX]` for web and `[last WORKER_MIN, last MAX]` for workflows. The workflow selects only a window where `minimum <= target head` and `maximum >= target MINIMUM_RUNTIME`. A deployment that fails this cannot serve the new floor.
- The provisioner refuses unless the hosted floor equals the checked `MINIMUM_RUNTIME_SCHEMA_REVISION`, or a reviewed exception matches. So if `MINIMUM_RUNTIME_SCHEMA_REVISION` differs between the two SHAs, an ordinary release is refused.
- Older serving readiness formats (`legacy`, `window`, `sending`, `slack` for web; a `bootstrap` form for both) are accepted by the preflight and recheck steps. They are listed in the stage references.

### Pinned bridges

If the floor rose, find a pinned path whose target equals this head and floor:

```sh
grep -n 'TARGET_SCHEMA_HEAD}" = ' .github/workflows/deploy-staging.yml
grep -n 'checkedHead !==\|checkedFloor !==' scripts/database/provision-hosted-database.ts
grep -n 'reviewedEmptyStagingUpgrades\|reviewedStagingContractBridges\|isReviewed' scripts/database/provision-hosted-database.ts
```

Each staging bridge input, the matching `--verify-*` and `--apply-*` provisioner mode, and the production `linkedInProductionBridge` key are pinned to one exact head and floor. Several also pin source readiness values and source deployment commits. Pass: a path exists for this head and floor, and its prerequisites hold (check 12). Fail: no path exists. The verdict is NO-GO and the next step is a reviewed bridge, which `raising-the-schema-floor` owns. Production has no empty-upgrade or staging-style bridge. Only the LinkedIn path is accepted. The retired `sourcingContractBridge`, `candidateReviewContractBridge` and `outreachContractBridge` keys must be false.

## 6. Inngest registry inventory

Required by: the steps "Sync and verify staging workflow registry" and "Sync and verify production workflow registry". Each pins the exact id list, per-function trigger counts and the total. The candidate and canonical workflow checks pin `function_count`. Production preflight and recovery also pin the count and a copy of the manifest.

Compare the three manifests mechanically:

```sh
pairs() { grep -oE '\["[a-z0-9-]+", ?[0-9]+\]' "$1" | sed -E 's/ //g' | sort -u; }
diff <(pairs .github/workflows/deploy-staging.yml) <(pairs .github/workflows/deploy-production.yml)
diff <(pairs .github/workflows/deploy-staging.yml) <(pairs scripts/local/verify-workflow-runtime.ts)
pairs .github/workflows/deploy-staging.yml | wc -l
```

Then look for changed functions between the two SHAs:

```sh
git diff <last-sha> <sha> -- apps/workflows/src/inngest apps/workflows/src/app/api/inngest/route.ts
```

Pass: no diff between manifests, the count equals the literal in every `function_count`, `functionCount` and `length` assertion (the `limit=100` page size in `scripts/infrastructure/fetch-inngest-functions.sh` is not a count), and `apps/workflows/src/app/api/inngest/route.test.ts` agrees. If source added or removed a function, the same diff must change both YAMLs, the verify script and the tests. Failure handlers add `-failure` ids, so do not count `id:` lines in source. Hand off to `adding-an-inngest-function` for the registry inventory rules.

## 7. Environment names and gates

Required by: the preflight step's `env:` block, the deploy steps' `--env=` lists, and the allowlist assertions in the two workflow tests.

```sh
git diff <last-sha> <sha> -- packages/config/src .env.example \
  .github/workflows/deploy-staging.yml .github/workflows/deploy-production.yml
```

For each new name, confirm it appears in:

1. the config schema under `packages/config/src` and in `.env.example`;
2. the preflight `env:` block of both deploy workflows, as `vars.` for a flag or `secrets.` for a credential;
3. the `--env="NAME=` list of the runtime that reads it (the workflow tests compare these lists exactly);
4. the hosted environment for the target, by name.

Hosted names, never values:

```sh
gh variable list --env <target> --repo <owner>/<repo> --json name,updatedAt
gh secret list --env <target> --repo <owner>/<repo> --json name,updatedAt
```

If the installed `gh` lacks `--json`, ignore any value column and never copy it. Variables such as the Slack member list or the scoped grant carry identifiers: do not print them. The `*_ENABLED` flags are plain `0` or `1`. You may report a flag value, because candidate and canonical readiness must equal it. The workflow compares the readiness booleans to these variables. Staging Slack and Instantly secrets are withheld unless their flag is exactly `1`. Production forwards the Instantly pair without that condition (compare the two preflight blocks).

If `gh` cannot read the environment, report the names as unverified and list them for the owner. Hand off to `adding-a-feature-gate` for how a gate is declared.

## 8. Workflow contract tests

```sh
pnpm exec tsx --test scripts/infrastructure/staging-deployment-workflow.test.ts \
  scripts/infrastructure/production-deployment-workflow.test.ts
```

These read the YAML and run extracted shell fragments against stub `curl` binaries in a temp directory. They use no network and no Docker. Pass: all tests pass. They prove the YAML still has the shape the stage references describe. They do not prove hosted settings.

## 9. Hosted boundary

Staging: the `staging` environment must allow only `main`.

```sh
gh api repos/<owner>/<repo>/environments/staging
gh api repos/<owner>/<repo>/environments/staging/deployment-branch-policies
```

Production: run the three `gh api ... | jq --exit-status` checks in the "Create the GitHub release boundary" section of `infrastructure/vercel/PRODUCTION_RELEASE.md`. They verify branch protection on `production-release` (one fresh approving review, last-push approval, stale-review dismissal, conversation resolution, administrator enforcement, no force push or deletion) and a single `production-release` branch policy on the `production` environment with no required reviewers. Report each as pass, fail or unverified. Read the Status paragraph at the top of that file and quote any blocker it still records. The workflow verifies the Vercel project settings itself.

Database login slot: `WEB_DATABASE_URL` and `WORKER_DATABASE_URL` must use the same slot, `provena_web_login_*` and `provena_worker_login_*` ending in `blue` or `green`. The preflight step enforces this through `loadHostedDatabaseProvisioningConfig`. The slot is inside a secret, so only the owner can say which one this release uses. Ask, and record a slot change as a deliberate rotation. See `references/rollback.md`.

## 10. Backup recency

The deploy workflows do not require a backup for an ordinary release. The only enforced backup is the Outreach bridge (check 12). This check is a policy risk read.

```sh
gh api "repos/<owner>/<repo>/actions/workflows/backup-production.yml/runs?per_page=10" \
  --jq '[.workflow_runs[] | {id, event, conclusion, created_at}]'
```

`backup-production.yml` runs daily and on dispatch from `main`. A successful run within about a day is current. Older, or none, is a named risk. Report the newest success id and its age. Also read the Status paragraph of `infrastructure/vercel/PRODUCTION_RELEASE.md` for a recorded backup limitation. For staging, a backup matters only when a bridge is selected.

## 11. Release contents

```sh
git log --oneline --no-merges <last-sha>..<sha>
git diff --stat <last-sha> <sha> -- supabase/migrations apps/workflows/src/inngest \
  packages/config .github/workflows infrastructure
gh pr list --repo <owner>/<repo> --state open --base main --json number,title,isDraft,headRefName
```

For production also list open PRs with base `production-release`. A second release request open at the same time is a conflict risk. List approved, green PRs that are not in the range: say they are not included. Flag any commit that touches migrations, the registry, environment names or the deploy workflows themselves. A hotfix on `main` after `<sha>` means the report is stale (check 1).

## 12. Maintenance prerequisites

Only when a bridge or maintenance mode is selected. Each preparation workflow shares the release concurrency group of its environment, so it cannot overlap a release.

| Mode                                     | Prerequisites the workflow checks                                                                                                                                                                                           |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Staging `staging_contract_bridge`        | Closed Auth (site URL, callback, Before User Created hook, every `external_*_enabled` false). Recorded bootstrap deployment ids present. Source readiness values pinned in the step.                                        |
| Staging `scoped_sending_contract_bridge` | The above, plus Inngest `INNGEST_ENVIRONMENT=staging` with the app archived, and `INSTANTLY_PROVIDER_EXECUTION_ENABLED`, `SENDING_RELEASE_ENABLED`, `SND06_INACTIVE_CAMPAIGN_ENABLED`, `TRIAGE_REPLY_SEND_ENABLED` not `1`. |
| Staging `slack_contract_bridge`          | The scoped list, plus `SLACK_CLIENT_APPROVAL_ENABLED` not `1`.                                                                                                                                                              |
| Staging `empty_staging_contract_upgrade` | Closed Auth and an empty database, checked again inside the provisioner.                                                                                                                                                    |
| Production `linkedInProductionBridge`    | `bootstrapFoundation: false`. Gates not `1`, including `HEYREACH_DELIVERY_ENABLED`. Snapshot run, preparation run and the two variables below.                                                                              |

For staging bridges, also see `prepare-staging-maintenance.yml` and `backup-staging-maintenance.yml`. They need the confirmed project ref, the exact current canonical deployment ids, evidence and an attestation that workers are drained. The "archived app" check does not prove running steps stopped, so ask for the operator's drain evidence.

For the production LinkedIn bridge, the step "Verify exact LinkedIn maintenance boundary" requires:

- variables `SOURCING_MAINTENANCE_BACKUP_RUN_ID` and `SOURCING_MAINTENANCE_RESTORE_EVIDENCE` on the `production` environment (check names only);
- `HEYREACH_DELIVERY_ENABLED` and `CONTACT_ENRICHMENT_ENABLED` not `1`, in addition to the Sending, Instantly, `snd06`, Triage reply and Slack gates. The provisioning step checks the two LinkedIn gates again right before the apply;
- a `Snapshot production sourcing maintenance` run (`backup-production-sourcing-maintenance.yml`, profile `linkedin`) on the same branch and commit as the deploy run (the exact `release-candidate/<sha>` for an explicit dispatch, or `production-release`), succeeded, under 24 hours old, with exactly one unexpired artifact named `production-maintenance-<run-id>-...`;
- `prepare-production-sourcing-maintenance.yml` run on that same branch and commit with profile `linkedin`, which routes both canonical domains to the recorded maintenance deployments. It also re-checks `CI` and `Database` for the source SHA and that it is the current `main` tip;
- the Inngest app archived at the start, and an operator unarchive within 120 seconds after the canonical workflow passes readiness (step "Wait for candidate review operator unarchive").

The `linkedin` source profile pins ledger head `20261127080900`, floor
`20261117030958`, web minimum `20261127080700` and worker minimum
`20261127080900`, the window of the build serving production before this
release. Preparation requires the serving production source's Sending gate to be
true (staging's must be false), while the maintenance environment's positive
gates must be closed. Staging crossed the same transition through
`linkedin_staging_bridge=true` with the same profile.

An explicit dispatch of `deploy-production.yml` with
`linkedin_production_bridge=true` and no release batch is the usual path. A
`production-release` request instead holds exactly `releaseSha`,
`bootstrapFoundation: false` and `linkedInProductionBridge: true`, needs the
normal second-person review, and cannot pass its snapshot check on the first push.
The provisioner admits the target head `20261129093717` with floor
`20261127081500` and each committed intermediate pair: `20261127080900` to
`20261127081200` with floor `20261117030958`, `20261127081300` and
`20261127081400` with floor `20261127081300`, and `20261127081500` to
`20261127081700` with floor `20261127081500`. Any other head/floor is refused.
Once migration starts, retain maintenance and recover forward; do not restore the
old application onto the new floor. This bridge neither enables Sending or
HeyReach delivery nor records provider capability proof.

Not release dependencies: `recovery-drills.yml` and `recovery-cleanup.yml` (restore drills against a dedicated recovery project), `bootstrap-production-member.yml` (first Member, after a release), `chat-rollout-production.yml` (chat pilot and everyone switch, after a release), `autonomous-sourcing-policy-production.yml` (autonomous sourcing settings, after a release) and `scoped-sending-health.yml` (staging health read after a compatible deploy).

## 13 and 14. Rollback and approvals

Rollback: read `references/rollback.md`. State in the report whether the release is reversible (ordinary additive release with a re-proved predecessor) or forward-only (any bridge, empty upgrade, or a floor above the predecessor's maximum).

Approvals, as the files record them:

- Staging: dispatch needs write access to the repository. The `staging` environment allows only `main` and, per `infrastructure/vercel/README.md`, has no reviewer gate. The approver is whoever owns the decision. Name them in the report.
- Production: the request PR into `production-release` needs a fresh approving review from a person other than the author. Administrator enforcement applies. The environment has no reviewers on this plan. The protected PR is the approval.
- Hosted secrets and variables belong to their owners. Name the owner of any item reported unverified.

## Dispatch text

Print these as text. Never run them.

Staging, from `main`, with all mode inputs false for an ordinary release. For a bridge, set exactly one mode input to `true` and keep `bootstrap_foundation` false:

```sh
gh workflow run deploy-staging.yml --ref main \
  -f bootstrap_foundation=false \
  -f empty_staging_contract_upgrade=false \
  -f staging_contract_bridge=false \
  -f scoped_sending_contract_bridge=false \
  -f slack_contract_bridge=false
```

Production: a reviewed PR, not a dispatch. From the exact current `main` tip, on a branch named `<type>/<kebab-summary>` such as `infra/release-production-<short-sha>`:

```sh
jq --null-input --arg release_sha "<sha>" \
  '{releaseSha: $release_sha, bootstrapFoundation: false}' \
  > infrastructure/vercel/production-release.json
```

For the LinkedIn bridge the file holds exactly `releaseSha`, `bootstrapFoundation: false` and `linkedInProductionBridge: true`. Any other key or type is refused. Commit only that file, open a PR targeting `production-release` using `.github/PULL_REQUEST_TEMPLATE.md`, and have a second person approve it. Merging it is what starts the release.

# Vercel production release

**Status:** The production release path cannot run. The private repository's
GitHub Team plan cannot enforce environment reviewers. The chosen replacement
is a protected `production-release` branch requiring another person's PR
approval. That branch is now protected with one required fresh review,
administrator enforcement, and no force push or deletion. The production
environment accepts only `production-release`. Verified nonsecret project,
origin, and bootstrap identifiers are installed, but required release secrets
are absent; one optional Instantly secret predates this
setup. A separate, empty East US PostgreSQL 17
Supabase Micro project exists without PITR or a recovery project. Both Vercel
projects exist with two team owners; both credential-free bootstraps now pass
liveness from their immutable deployment URLs and canonical domains. The web
bootstrap was replaced from merged `main` after the first one failed liveness.
The Inngest `production` environment exists without a synced app. Separate
`provena-web-production` and `provena-workflows-production` Sentry projects
exist under `#provena`, but their DSNs, release upload identity, and OTLP
configuration are not wired. AWS backups are not live.<br>
**Last verified:** October 6, 2026

This capability owns generic production deployment infrastructure and applies
the checked migration history, including dormant product tables. Applying
those tables does not activate product behavior or create Auth or Storage
resources, provider settings, business functions, schedules, or product smoke
records.

## Release boundary

[`deploy-production.yml`](../../.github/workflows/deploy-production.yml) is a
non-cancelling `release-production` workflow triggered by pushes to
`production-release`. It refuses any push that did not change
`infrastructure/vercel/production-release.json`. The
branch must require a fresh approval by a different person, apply protection to
administrators, and disallow bypass, force pushes, and deletion. The production
environment must allow only that exact branch. The workflow reads the reviewed
request, proves the triggering commit is the current release-branch tip, proves
its exact 40-character SHA is the current `main` tip, and proves GitHub recorded
a successful `staging` environment deployment for the same SHA. A manual
workflow dispatch is unavailable. The environment scopes credentials to the
release job, and the authorization step runs before any release code or
database mutation.

After authorization it follows the checked staging ordering without a new
deployment abstraction:

1. check out and verify the exact release SHA;
2. install the frozen workspace, verify both exact Vercel project boundaries,
   validate every release/runtime value, and build both candidates;
3. capture both serving deployment identities and prove their runtime schema
   windows overlap the target database window;
4. run `pnpm db:hosted:provision -- production` exactly once and recheck both
   unchanged serving deployments;
5. deploy, verify, and promote the exact workflow candidate, then sync the
   canonical route to the exact Inngest `production` environment and run only
   the triggerless `infrastructure-canary`;
6. deploy, verify, and promote the exact web candidate; and
7. write the schema/runtime windows and immutable deployment identities to the
   GitHub job summary.

The web deployment forwards the reviewed `SENDING_RELEASE_ENABLED` and
`SLACK_CLIENT_APPROVAL_ENABLED` GitHub variables. Its Slack bot token and signing
secret are populated only when the approval gate is exact `1`; core Slack
Member IDs and AI/provider credentials remain workflows-only. Candidate and
canonical readiness must agree with the reviewed web gate values. Recovery
accepts the captured legacy, window, Sending and Slack readiness formats while
checking their exact key sets, boolean gate types and stored schema windows;
it does not require the recovered deployment to adopt the failed candidate's
gates.

The workflow forwards only each runtime's allowlisted values. `DIRECT_URL`,
`SUPABASE_ACCESS_TOKEN`, `INNGEST_API_KEY`, `SENTRY_AUTH_TOKEN`, and the Vercel
token never enter either runtime. AWS backup credentials belong only to the
separate `production-backup` environment.

## Required hosted inventory

Create and independently record these resources before the first release PR:

| Platform    | Required production resource                                                                                   |
| ----------- | -------------------------------------------------------------------------------------------------------------- |
| GitHub      | protected `production-release` branch with second-person PR review; exact production environment branch policy |
| Supabase    | East US PostgreSQL 17 project on the selected paid backup/PITR plan                                            |
| Vercel      | `provena-web-production` and `provena-workflows-production` in the Provena team                                |
| Inngest     | `production` environment with app `provena-workflows`                                                          |
| Sentry/OTLP | production web/workflow projects, DSNs, release upload identity, and trace endpoints/headers                   |

The remaining first-release work includes carrying the reviewed release
workflow onto the protected branch, production Sentry/OTLP wiring, and a
backup/PITR policy suitable
for live data. The owners approved the lower-cost Micro Supabase foundation
with no HA, deferred PITR and a user-custodied database password. Do not put
live data into that project or install release credentials before the protected
branch and environment policy are verified. The Vercel team now has two owners.

## Create the GitHub release boundary

GitHub [supports protected branches in private Team repositories](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches),
although [required environment reviewers need a public repository or a higher
plan](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments).
The `production-release` branch was created from main commit
`51df7235b9a375ad23953f67a9458cfde8f5a20e` with no release-request file.
Its protection and the exact production environment branch policy were
verified on October 6, 2026. Before installing any production release value,
reverify one required approving PR review, stale-review
dismissal, approval of the most recent push, conversation resolution, and
administrator enforcement. Do not allow bypass, direct pushes, force pushes, or
deletion. Verify another human with GitHub write access can review. Configure
the `production` environment with exactly one custom branch policy,
`production-release`, replacing the current `main` policy. Keep the environment
free of required reviewers on Team; the protected PR is the approval gate.

Check the hosted settings before installing values and before each release:

```sh
export PROVENA_REPOSITORY='provena-eng/provena-os'
gh api "repos/${PROVENA_REPOSITORY}/branches/production-release/protection" | \
  jq --exit-status '
    .enforce_admins.enabled == true and
    .required_pull_request_reviews.required_approving_review_count >= 1 and
    .required_pull_request_reviews.dismiss_stale_reviews == true and
    .required_pull_request_reviews.require_last_push_approval == true and
    .required_conversation_resolution.enabled == true and
    .allow_force_pushes.enabled == false and
    .allow_deletions.enabled == false
  ' > /dev/null

gh api "repos/${PROVENA_REPOSITORY}/environments/production" | \
  jq --exit-status '
    .name == "production" and
    .deployment_branch_policy == {
      "protected_branches": false,
      "custom_branch_policies": true
    } and
    ([.protection_rules[] | select(.type == "required_reviewers")] | length) == 0
  ' > /dev/null

gh api \
  "repos/${PROVENA_REPOSITORY}/environments/production/deployment-branch-policies" | \
  jq --exit-status '
    .total_count == 1 and
    .branch_policies == [{id: .branch_policies[0].id,
      node_id: .branch_policies[0].node_id,
      name: "production-release", type: "branch"}]
  ' > /dev/null
```

GitHub administrators can change repository rules; record who owns that access
and review protection changes before a release. A direct push to the branch or
a manual workflow run is not an approved production release.

## Create and verify Supabase

An owner must first record the selected paid plan, compute size, HA choice,
PITR retention, spend controls, and database-password custodians. The CLI can
then create the project; include `--high-availability` only when that recorded
choice is enabled:

```sh
export PROVENA_SUPABASE_ORG_ID='<company-organization-id>'
export PROVENA_SUPABASE_SIZE='<selected-size>'
export PROVENA_SUPABASE_HIGH_AVAILABILITY='<true-or-false>'
read -r -s PROVENA_PRODUCTION_DATABASE_PASSWORD

provena_supabase_create_flags=(
  --org-id "${PROVENA_SUPABASE_ORG_ID}"
  --db-password "${PROVENA_PRODUCTION_DATABASE_PASSWORD}"
  --region us-east-1
  --size "${PROVENA_SUPABASE_SIZE}"
  --yes
)
case "${PROVENA_SUPABASE_HIGH_AVAILABILITY}" in
  true) provena_supabase_create_flags+=(--high-availability) ;;
  false) ;;
  *) exit 1 ;;
esac

supabase projects create 'Provena OS Production' \
  "${provena_supabase_create_flags[@]}"
unset PROVENA_PRODUCTION_DATABASE_PASSWORD
```

Wait for one exact healthy PostgreSQL 17 project and prove it differs from the
recorded staging ref:

```sh
export PROVENA_PRODUCTION_PROJECT_REF="$(
  supabase projects list --output json 2>/dev/null | jq --exit-status --raw-output \
    --arg organization "${PROVENA_SUPABASE_ORG_ID}" '
    [.[] | select(
      .name == "Provena OS Production" and
      .organization_id == $organization and
      .region == "us-east-1" and
      .status == "ACTIVE_HEALTHY" and
      .database.postgres_engine == "17"
    )] | if length == 1 then .[0].id else empty end
  '
)"
test "${#PROVENA_PRODUCTION_PROJECT_REF}" = 20
export PROVENA_STAGING_PROJECT_REF="$(
  gh variable get SUPABASE_PROJECT_REF \
    --env staging \
    --repo "${PROVENA_REPOSITORY}"
)"
test "${PROVENA_PRODUCTION_PROJECT_REF}" != "${PROVENA_STAGING_PROJECT_REF}"

supabase backups list --project-ref "${PROVENA_PRODUCTION_PROJECT_REF}"
supabase ssl-enforcement get \
  --project-ref "${PROVENA_PRODUCTION_PROJECT_REF}" \
  --output json \
  --experimental
```

The backup listing is evidence, not a way to select or enable the plan. Confirm
the recorded PITR/retention policy in the company inventory and Supabase control
plane before the first release. The first release enables database TLS when
needed and proves it active before migrations. Do not run a manual `db push`.

Install only the browser-safe identifiers at this point:

```sh
printf '%s' "${PROVENA_PRODUCTION_PROJECT_REF}" | \
  gh variable set SUPABASE_PROJECT_REF \
    --env production --repo "${PROVENA_REPOSITORY}"
printf '%s' "${PROVENA_STAGING_PROJECT_REF}" | \
  gh variable set STAGING_SUPABASE_PROJECT_REF \
    --env production --repo "${PROVENA_REPOSITORY}"
printf '%s' "${PROVENA_SUPABASE_ORG_ID}" | \
  gh variable set SUPABASE_ORG_ID \
    --env production --repo "${PROVENA_REPOSITORY}"
printf '%s' 'us-east-1' | \
  gh variable set SUPABASE_REGION \
    --env production --repo "${PROVENA_REPOSITORY}"
printf 'https://%s.supabase.co' "${PROVENA_PRODUCTION_PROJECT_REF}" | \
  gh variable set NEXT_PUBLIC_SUPABASE_URL \
    --env production --repo "${PROVENA_REPOSITORY}"
supabase projects api-keys \
  --project-ref "${PROVENA_PRODUCTION_PROJECT_REF}" \
  --output json | jq --exit-status --raw-output '
    .[] | select(
      .name == "default" and (.api_key | startswith("sb_publishable_"))
    ) | .api_key
  ' | gh variable set NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY \
    --env production --repo "${PROVENA_REPOSITORY}"
```

Enter the access token and three distinct TLS database URLs later through the
protected prompts listed below. The release creates only the selected same-slot
web/worker logins and verifies their pooled connections.

## Create and verify Vercel

After confirming continued Pro billing and two recovery-capable team owners,
create both unlinked projects and apply the exact checked settings:

```sh
vercel project add provena-web-production --scope provena1 --non-interactive
vercel project add provena-workflows-production --scope provena1 --non-interactive

for project in provena-web-production provena-workflows-production; do
  if [[ "${project}" == 'provena-web-production' ]]; then
    root='apps/web'
    build='pnpm --workspace-root build'
  else
    root='apps/workflows'
    build='pnpm --workspace-root build:workflows'
  fi
  settings_file="$(mktemp)"
  jq --null-input \
    --arg root "${root}" \
    --arg build "${build}" '
    {
      framework: "nextjs",
      rootDirectory: $root,
      buildCommand: $build,
      installCommand: "corepack enable pnpm && pnpm install --frozen-lockfile",
      nodeVersion: "24.x",
      sourceFilesOutsideRootDirectory: true,
      serverlessFunctionRegion: "iad1",
      previewDeploymentsDisabled: true,
      ssoProtection: {
        deploymentType: "prod_deployment_urls_and_all_previews"
      }
    }
  ' > "${settings_file}"
  vercel api "/v9/projects/${project}" \
    --method PATCH \
    --input "${settings_file}" \
    --scope provena1 \
    --silent
done
```

For each project, run the same three read-only checks enforced by the release:

```sh
export PROVENA_VERCEL_ORG_ID="$(
  vercel api /v9/projects/provena-web-production \
    --scope provena1 --raw | jq --exit-status --raw-output '.accountId'
)"
export PROVENA_WEB_PROJECT_ID="$(
  vercel api /v9/projects/provena-web-production \
    --scope provena1 --raw | jq --exit-status --raw-output '.id'
)"
export PROVENA_WORKFLOWS_PROJECT_ID="$(
  vercel api /v9/projects/provena-workflows-production \
    --scope provena1 --raw | jq --exit-status --raw-output '.id'
)"
for project in provena-web-production provena-workflows-production; do
  if [[ "${project}" == 'provena-web-production' ]]; then
    root='apps/web'
    build='pnpm --workspace-root build'
  else
    root='apps/workflows'
    build='pnpm --workspace-root build:workflows'
  fi
  vercel api "/v9/projects/${project}" --scope provena1 --raw | jq '{
    name, accountId, framework, rootDirectory, buildCommand, installCommand,
    nodeVersion, sourceFilesOutsideRootDirectory, serverlessFunctionRegion,
    previewDeploymentsDisabled, link, ssoProtection
  }' | jq --exit-status \
    --arg project "${project}" \
    --arg organization "${PROVENA_VERCEL_ORG_ID}" \
    --arg root "${root}" \
    --arg build "${build}" '
    .name == $project and
    .accountId == $organization and
    .framework == "nextjs" and
    .rootDirectory == $root and
    .buildCommand == $build and
    .installCommand == "corepack enable pnpm && pnpm install --frozen-lockfile" and
    .nodeVersion == "24.x" and
    .sourceFilesOutsideRootDirectory == true and
    .serverlessFunctionRegion == "iad1" and
    .previewDeploymentsDisabled == true and
    .link == null and
    .ssoProtection.deploymentType == "prod_deployment_urls_and_all_previews"
  ' > /dev/null
  vercel api "/v9/projects/${project}/domains" \
    --scope provena1 --raw | jq --exit-status --arg project "${project}" \
      --from-file scripts/infrastructure/production-project-domains.jq > /dev/null
  vercel api "/v10/projects/${project}/env" \
    --scope provena1 --raw | \
    jq --exit-status '.envs == [] and .hiddenProductionEnvCount == 0' > /dev/null
done
```

From a clean clone of merged `main`, install the frozen workspace, set
`VERCEL_ORG_ID` and one exact `VERCEL_PROJECT_ID`, then use the pinned release
CLI to pull, build, and deploy without any runtime value. Repeat for the other
project:

```sh
corepack pnpm install --frozen-lockfile
export VERCEL_CLI_VERSION='59.3.0'
export VERCEL_ORG_ID="${PROVENA_VERCEL_ORG_ID}"
export VERCEL_PROJECT_ID="${PROVENA_WEB_PROJECT_ID}"
corepack pnpm dlx vercel@${VERCEL_CLI_VERSION} pull \
  --yes --environment=production --scope provena1
corepack pnpm dlx vercel@${VERCEL_CLI_VERSION} build --prod --scope provena1
export PROVENA_WEB_BOOTSTRAP_URL="$(
  corepack pnpm dlx vercel@${VERCEL_CLI_VERSION} deploy \
    --prebuilt --prod --scope provena1
)"

export VERCEL_PROJECT_ID="${PROVENA_WORKFLOWS_PROJECT_ID}"
corepack pnpm dlx vercel@${VERCEL_CLI_VERSION} pull \
  --yes --environment=production --scope provena1
corepack pnpm dlx vercel@${VERCEL_CLI_VERSION} build --prod --scope provena1
export PROVENA_WORKFLOWS_BOOTSTRAP_URL="$(
  corepack pnpm dlx vercel@${VERCEL_CLI_VERSION} deploy \
    --prebuilt --prod --scope provena1
)"
```

Both immutable URLs and both canonical origins must return exact liveness, and
both immutable deployments must resolve to the recorded project and ID:

```sh
export VERCEL_PROJECT_ID="${PROVENA_WEB_PROJECT_ID}"
corepack pnpm dlx vercel@${VERCEL_CLI_VERSION} curl /api/health \
  --deployment="${PROVENA_WEB_BOOTSTRAP_URL}" --scope provena1 -- | \
  jq --exit-status '. == {"status":"ok"}' > /dev/null
export VERCEL_PROJECT_ID="${PROVENA_WORKFLOWS_PROJECT_ID}"
corepack pnpm dlx vercel@${VERCEL_CLI_VERSION} curl /api/health \
  --deployment="${PROVENA_WORKFLOWS_BOOTSTRAP_URL}" --scope provena1 -- | \
  jq --exit-status '. == {"status":"ok"}' > /dev/null
curl --fail --silent --show-error \
  'https://provena-web-production.vercel.app/api/health' | \
  jq --exit-status '. == {"status":"ok"}' > /dev/null
curl --fail --silent --show-error \
  'https://provena-workflows-production.vercel.app/api/health' | \
  jq --exit-status '. == {"status":"ok"}' > /dev/null

export PROVENA_WEB_BOOTSTRAP_ID="$(
  export VERCEL_PROJECT_ID="${PROVENA_WEB_PROJECT_ID}"
  vercel inspect "${PROVENA_WEB_BOOTSTRAP_URL}" \
    --scope provena1 --json | jq --exit-status --raw-output \
    --arg url "${PROVENA_WEB_BOOTSTRAP_URL}" '
      select(
        (.id | startswith("dpl_")) and
        .readyState == "READY" and
        .target == "production" and
        .name == "provena-web-production" and
        ("https://" + .url) == $url
      ) | .id
    '
)"
export PROVENA_WORKFLOWS_BOOTSTRAP_ID="$(
  export VERCEL_PROJECT_ID="${PROVENA_WORKFLOWS_PROJECT_ID}"
  vercel inspect "${PROVENA_WORKFLOWS_BOOTSTRAP_URL}" \
    --scope provena1 --json | jq --exit-status --raw-output \
    --arg url "${PROVENA_WORKFLOWS_BOOTSTRAP_URL}" '
      select(
        (.id | startswith("dpl_")) and
        .readyState == "READY" and
        .target == "production" and
        .name == "provena-workflows-production" and
        ("https://" + .url) == $url
      ) | .id
    '
)"
```

Store the two IDs as nonsecret variables, the exact origins as variables, and
the organization/project IDs as encrypted environment secrets. Read every
value from the just-verified API response or shell variable; never transcribe
an ID from UI text.

```sh
printf '%s' 'https://provena-web-production.vercel.app' | \
  gh variable set VERCEL_WEB_ORIGIN \
    --env production --repo "${PROVENA_REPOSITORY}"
printf '%s' 'https://provena-workflows-production.vercel.app' | \
  gh variable set VERCEL_WORKFLOWS_ORIGIN \
    --env production --repo "${PROVENA_REPOSITORY}"
printf '%s' "${PROVENA_WEB_BOOTSTRAP_ID}" | \
  gh variable set VERCEL_WEB_BOOTSTRAP_DEPLOYMENT_ID \
    --env production --repo "${PROVENA_REPOSITORY}"
printf '%s' "${PROVENA_WORKFLOWS_BOOTSTRAP_ID}" | \
  gh variable set VERCEL_WORKFLOWS_BOOTSTRAP_DEPLOYMENT_ID \
    --env production --repo "${PROVENA_REPOSITORY}"
printf '%s' "${PROVENA_VERCEL_ORG_ID}" | \
  gh secret set VERCEL_ORG_ID \
    --env production --repo "${PROVENA_REPOSITORY}"
printf '%s' "${PROVENA_WEB_PROJECT_ID}" | \
  gh secret set VERCEL_WEB_PROJECT_ID \
    --env production --repo "${PROVENA_REPOSITORY}"
printf '%s' "${PROVENA_WORKFLOWS_PROJECT_ID}" | \
  gh secret set VERCEL_WORKFLOWS_PROJECT_ID \
    --env production --repo "${PROVENA_REPOSITORY}"
```

Both Vercel projects use the same checked settings as staging: Next.js, Node.js
`24.x`, root `apps/web` or `apps/workflows`, the corresponding workspace build
command, North Virginia function region `iad1`, frozen root install, source
files outside the root, no Git link, no persistent custom environment values,
disabled Git previews, and protected immutable deployment URLs. Each project
owns its matching `<project>.vercel.app` production domain. The web project
also serves `useprovena.ai`. Its `www` alias permanently redirects to the
apex. Release probes use the two project hostnames.

The production workflow supplies `https://useprovena.ai` as `APP_ORIGIN` to
both runtimes. Supabase Auth uses the same Site URL and the exact redirect URL
`https://useprovena.ai/auth/callback`. When moving sign-in, add the new callback
before promoting the app, retain the previous callback during the transition,
and verify a sign-in on the new origin before removing the old callback. For a
rollback, restore the previous callback and Site URL before restoring the app.

Before introducing runtime credentials, publish one credential-free liveness
bootstrap for each project and record its immutable deployment ID. `/api/health`
must return exact `200 {"status":"ok"}`. Workflow registration and both
readiness endpoints remain unavailable until the first credentialed release.

Do not run the first release or put live data into the production Supabase
project until owners have selected and verified the backup/PITR policy, spend
controls, and recovery ownership. Do not deploy the AWS backup foundation from
a root-derived or expired AWS session.

## Protected environment values

Set these nonsecret `production` environment variables:

- `SUPABASE_ORG_ID`, `SUPABASE_PROJECT_REF`, and
  `SUPABASE_REGION=us-east-1`;
- `STAGING_SUPABASE_PROJECT_REF`, copied from the protected staging inventory
  solely to prove production targets a different project;
- `NEXT_PUBLIC_SUPABASE_URL` and
  `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`;
- `VERCEL_WEB_ORIGIN=https://provena-web-production.vercel.app` and
  `VERCEL_WORKFLOWS_ORIGIN=https://provena-workflows-production.vercel.app`;
- both `VERCEL_*_BOOTSTRAP_DEPLOYMENT_ID` values;
- `INNGEST_ENVIRONMENT=production`;
- `SENTRY_ORG`, `SENTRY_WEB_PROJECT`, `SENTRY_WORKFLOWS_PROJECT`, and both
  `SENTRY_*_OTLP_TRACES_ENDPOINT` values.

Set these encrypted `production` environment secrets through protected prompts:

- `SUPABASE_ACCESS_TOKEN`, `DIRECT_URL`, `WEB_DATABASE_URL`, and
  `WORKER_DATABASE_URL`;
- `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_WEB_PROJECT_ID`, and
  `VERCEL_WORKFLOWS_PROJECT_ID`;
- `HEALTHCHECK_TOKEN`, `INTERNAL_SERVICE_TOKEN`, `INNGEST_EVENT_KEY`,
  `INNGEST_SIGNING_KEY`, and `INNGEST_API_KEY`;
- optional `INNGEST_SIGNING_KEY_FALLBACK` only during rotation;
- optional paired `INSTANTLY_API_KEY` and `INSTANTLY_WEBHOOK_SECRET` once the
  production Instantly workspace issues the key;
- `SENTRY_AUTH_TOKEN`, both `SENTRY_*_DSN` values, and both
  `SENTRY_*_OTLP_HEADERS` values.

Install the remaining nonsecret values and secrets only after their owning
service has been verified. Commands without a pipe open a protected prompt and
do not place the value in shell history:

```sh
printf '%s' 'production' | gh variable set INNGEST_ENVIRONMENT \
  --env production --repo "${PROVENA_REPOSITORY}"
gh variable set SENTRY_ORG \
  --env production --repo "${PROVENA_REPOSITORY}"
gh variable set SENTRY_WEB_PROJECT \
  --env production --repo "${PROVENA_REPOSITORY}"
gh variable set SENTRY_WORKFLOWS_PROJECT \
  --env production --repo "${PROVENA_REPOSITORY}"
gh variable set SENTRY_WEB_OTLP_TRACES_ENDPOINT \
  --env production --repo "${PROVENA_REPOSITORY}"
gh variable set SENTRY_WORKFLOWS_OTLP_TRACES_ENDPOINT \
  --env production --repo "${PROVENA_REPOSITORY}"

gh secret set SUPABASE_ACCESS_TOKEN \
  --env production --repo "${PROVENA_REPOSITORY}"
gh secret set DIRECT_URL \
  --env production --repo "${PROVENA_REPOSITORY}"
gh secret set WEB_DATABASE_URL \
  --env production --repo "${PROVENA_REPOSITORY}"
gh secret set WORKER_DATABASE_URL \
  --env production --repo "${PROVENA_REPOSITORY}"
gh secret set VERCEL_TOKEN \
  --env production --repo "${PROVENA_REPOSITORY}"
openssl rand -hex 32 | gh secret set HEALTHCHECK_TOKEN \
  --env production --repo "${PROVENA_REPOSITORY}"
openssl rand -hex 32 | gh secret set INTERNAL_SERVICE_TOKEN \
  --env production --repo "${PROVENA_REPOSITORY}"
gh secret set INNGEST_EVENT_KEY \
  --env production --repo "${PROVENA_REPOSITORY}"
gh secret set INNGEST_SIGNING_KEY \
  --env production --repo "${PROVENA_REPOSITORY}"
gh secret set INNGEST_API_KEY \
  --env production --repo "${PROVENA_REPOSITORY}"
gh secret set SENTRY_AUTH_TOKEN \
  --env production --repo "${PROVENA_REPOSITORY}"
gh secret set SENTRY_WEB_DSN \
  --env production --repo "${PROVENA_REPOSITORY}"
gh secret set SENTRY_WORKFLOWS_DSN \
  --env production --repo "${PROVENA_REPOSITORY}"
gh secret set SENTRY_WEB_OTLP_HEADERS \
  --env production --repo "${PROVENA_REPOSITORY}"
gh secret set SENTRY_WORKFLOWS_OTLP_HEADERS \
  --env production --repo "${PROVENA_REPOSITORY}"
```

Add `INNGEST_SIGNING_KEY_FALLBACK` through the same protected prompt only
during an active signing-key rotation. Verify installed names, never values,
with `gh variable list --env production` and
`gh secret list --env production`.

Never copy interactive CLI refresh credentials into GitHub. Record ownership,
rotation, recovery, and expiry outside the repository.

## First release

Do not open a release PR until the branch protection, exact environment policy,
and every required value are verified and the selected SHA has a successful
protected staging deployment. The first request may set
`bootstrapFoundation: true` only while both canonical project domains still
resolve to the separately recorded bootstrap deployment IDs. Every later
request uses `false` and requires normal authenticated readiness from both
serving deployments. Start the request branch from the exact current `main`
tip, add only the request file below, and open a PR targeting
`production-release`. A different GitHub reviewer with write access approves
it before merge. The resulting push triggers the production workflow.

```sh
export PROVENA_RELEASE_SHA="$(
  gh api repos/provena-eng/provena-os/commits/main --jq '.sha'
)"
[[ "${PROVENA_RELEASE_SHA}" =~ ^[0-9a-f]{40}$ ]]
jq --null-input --arg release_sha "${PROVENA_RELEASE_SHA}" \
  '{releaseSha: $release_sha, bootstrapFoundation: true}' \
  > infrastructure/vercel/production-release.json
```

Use `bootstrapFoundation: false` for every subsequent release. The file belongs
on the reviewed release PR, not on `main`; never update it by pushing directly
to `production-release`. The workflow refuses a stale release-branch push, a
SHA other than the current `main` tip, or a SHA without successful staging
deployment evidence.

Approval, migration, deployment, Inngest sync, and rollback evidence stay in
the protected workflow run. The generic canary is the only smoke path here;
authenticated commands, callbacks, inbox/outbox behavior, and audit records
arrive with their owning full-stack feature.

## Rollback

Never reverse an applied migration. On failure, the workflow restores a prior
immutable deployment only when the configured project domain still points to
its own candidate, verifies the recovered identity and health, and resyncs the
prior workflow registry when necessary. A database mistake is repaired with a
reviewed forward migration. Follow the staging runbook's first-release
exception: after the initial Inngest sync has begun, retain the verified
workflow candidate and recover its sync because the credential-free bootstrap
cannot recreate a cloud registry.

Provision and rehearse retained AWS backups separately through the
[AWS production backup runbook](../aws/README.md); no AWS value belongs to this
release environment.

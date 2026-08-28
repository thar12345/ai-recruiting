# Vercel staging release

**Status:** Both staging Vercel projects and their liveness-only bootstrap
deployments are live; the combined database/workflow/web release is checked but
cannot run until the remaining protected Supabase, Vercel, readiness, and
Inngest, Sentry, and OTLP credentials are supplied<br>
**Last verified:** August 28, 2026

This capability owns generic staging deployment infrastructure only. It does
not create product tables, Auth or Storage resources, provider settings,
business functions, schedules, or product smoke paths.

## Live inventory

The Provena Vercel team owns these two projects:

| Project                     | Root             | Build command                           | Runtime database login   |
| --------------------------- | ---------------- | --------------------------------------- | ------------------------ |
| `provena-web-staging`       | `apps/web`       | `pnpm --workspace-root build`           | `provena_web_login_*`    |
| `provena-workflows-staging` | `apps/workflows` | `pnpm --workspace-root build:workflows` | `provena_worker_login_*` |

Both projects use Next.js, Node.js `24.x`, source files outside their root,
North Virginia function region `iad1`, frozen root installs, disabled Git
connections and Git-triggered previews, and protected immutable deployment
URLs. Their configured project production domains are public so liveness and
signed Inngest callbacks can reach them. The checked workflow verifies these
settings before any database change.

The only service origins are
`https://provena-web-staging.vercel.app` and
`https://provena-workflows-staging.vercel.app`. GitHub records those exact
configured project domains. Generated deployment URLs and generated team
aliases must not be used by the other runtime, Inngest, monitors, or operators.

Neither project stores persistent custom runtime values. The release passes
only deployment-scoped values. Web receives its origins/service identity,
public Supabase build/runtime values, `DATABASE_URL`, `INNGEST_EVENT_KEY`, and
`HEALTHCHECK_TOKEN`, its Sentry server/browser DSN, and its OTLP endpoint/header
pair. Workflows receives its generic runtime identity, `WORKER_DATABASE_URL`,
the Inngest event/signing keys, the same readiness token, and its own Sentry/OTLP
values. Release-only values such as `DIRECT_URL`, `VERCEL_TOKEN`,
`SUPABASE_ACCESS_TOKEN`, `INNGEST_API_KEY`, `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`,
and `SENTRY_PROJECT` never enter a Vercel runtime.

The GitHub `staging` environment permits only `main`. It records both canonical
origins, both immutable bootstrap deployment IDs, the Supabase target/public
URL/publishable key, and the exact `INNGEST_ENVIRONMENT=staging` value. The
Vercel organization and both project IDs are encrypted environment secrets.
No Sentry or OTLP variable/secret is installed there yet.

Both canonical bootstrap deployments return exact
`200 { "status": "ok" }` from `/api/health`. The workflow bootstrap was built
without local or hosted runtime configuration: `/api/inngest` returns exact
`503 { "status": "unavailable" }` and `/api/ready` reports `initializing` until
the first credentialed release. The bootstraps contain no database, Inngest,
provider, or observability credentials.

## Remaining protected values

The checked release still needs these GitHub `staging` environment secrets:

- `VERCEL_TOKEN`: an expiring token scoped to the Provena team;
- `SUPABASE_ACCESS_TOKEN`;
- `DIRECT_URL`, `WEB_DATABASE_URL`, and `WORKER_DATABASE_URL`;
- one generated `HEALTHCHECK_TOKEN` of at least 64 characters;
- staging `INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY`, and
  environment-scoped `INNGEST_API_KEY`;
- `INNGEST_SIGNING_KEY_FALLBACK` only while rotating a signing key;
- `SENTRY_AUTH_TOKEN`, `SENTRY_WEB_DSN`, `SENTRY_WORKFLOWS_DSN`,
  `SENTRY_WEB_OTLP_HEADERS`, and `SENTRY_WORKFLOWS_OTLP_HEADERS`.

It also needs these exact GitHub `staging` environment variables:

- `SENTRY_ORG`;
- `SENTRY_WEB_PROJECT` and `SENTRY_WORKFLOWS_PROJECT`;
- `SENTRY_WEB_OTLP_TRACES_ENDPOINT` and `SENTRY_WORKFLOWS_OTLP_TRACES_ENDPOINT`.

An Inngest organization owner must first create or select the `staging` custom
environment and issue its runtime and API keys. The authenticated local Inngest
CLI is not a Cloud provisioning identity. Sentry and OTLP values remain
required for hosted release now that the exporters are installed; do not use
fake telemetry values to satisfy configuration. The current local
`sentry-cli` token has only `org:ci`; `sentry-cli organizations list` returns
`403`, so it cannot discover, verify, or provision the web/workflow projects.
An authorized Sentry owner must first create or confirm those projects and
provide their slugs, DSNs, OTLP client endpoints/headers, and a release token.

Enter values directly through protected prompts so they do not enter shell
history:

```sh
gh secret set VERCEL_TOKEN --env staging --repo provena-eng/provena-os
gh secret set SUPABASE_ACCESS_TOKEN --env staging --repo provena-eng/provena-os
gh secret set DIRECT_URL --env staging --repo provena-eng/provena-os
gh secret set WEB_DATABASE_URL --env staging --repo provena-eng/provena-os
gh secret set WORKER_DATABASE_URL --env staging --repo provena-eng/provena-os
gh secret set INNGEST_EVENT_KEY --env staging --repo provena-eng/provena-os
gh secret set INNGEST_SIGNING_KEY --env staging --repo provena-eng/provena-os
gh secret set INNGEST_API_KEY --env staging --repo provena-eng/provena-os
gh secret set SENTRY_AUTH_TOKEN --env staging --repo provena-eng/provena-os
gh secret set SENTRY_WEB_DSN --env staging --repo provena-eng/provena-os
gh secret set SENTRY_WORKFLOWS_DSN --env staging --repo provena-eng/provena-os
gh secret set SENTRY_WEB_OTLP_HEADERS --env staging --repo provena-eng/provena-os
gh secret set SENTRY_WORKFLOWS_OTLP_HEADERS --env staging --repo provena-eng/provena-os
openssl rand -hex 32 | gh secret set HEALTHCHECK_TOKEN --env staging --repo provena-eng/provena-os
```

Set the five nonsecret Sentry values with `gh variable set --env staging` after
the project inventory is confirmed. The release maps `SENTRY_WEB_DSN` to both
web `SENTRY_DSN` and `NEXT_PUBLIC_SENTRY_DSN`; there is no separate GitHub
`NEXT_PUBLIC_SENTRY_DSN` value.

Do not copy interactive Vercel/Supabase refresh credentials into GitHub. Record
credential ownership and expiry in the company password manager/infrastructure
inventory.

## Release

[`deploy-staging.yml`](../../.github/workflows/deploy-staging.yml) runs only for
an explicit manual dispatch of `main`, through one non-cancelling
`release-staging` lock. It:

1. installs the frozen workspace, verifies both exact Vercel projects,
   requires both apps' Sentry/OTLP configuration, builds protected
   production-target candidates, and uploads release source maps before
   database mutation;
2. captures both serving deployment IDs and proves both runtime ranges overlap
   the checked target database window;
3. provisions the generic hosted database exactly once with
   `pnpm db:hosted:provision -- staging`, then rechecks both unchanged serving
   deployments against the expanded schema;
4. uploads the workflow candidate with only its runtime allowlist and verifies
   liveness, authenticated worker readiness, cloud-mode registration, and that
   the configured project domain has not changed;
5. promotes that already-production workflow deployment to the configured
   project domain, proves its canonical deployment ID and URL are unchanged,
   and syncs its public
   `/api/inngest` URL to the exact Inngest staging environment, verifies the
   single triggerless `infrastructure-canary`, and runs that canary to exact
   completion;
6. restores the already-built web candidate, verifies it while the prior web
   deployment remains canonical, promotes the exact production candidate to the
   configured project domain, and repeats liveness/readiness;
7. records prior and canonical candidate IDs plus the schema/runtime windows
   and verification outcomes in the GitHub job summary.

Candidates deliberately use `vercel build --prod` and
`vercel deploy --prebuilt --prod --skip-domain`. This preserves the
deployment-scoped build and runtime values on the artifact that is checked and
served; promoting a preview would rebuild with a different environment. Vercel
may still advance a generated team alias during upload, but `--skip-domain`
keeps the configured project domain on the prior deployment until promotion.
Candidate checks use the protected immutable URL, and cutover requires the
project domain to resolve to the same candidate ID and immutable URL—no clone
or rebuild is accepted.

The first credentialed run may enable `bootstrap_foundation` only while both
canonical deployments match their recorded bootstrap IDs. Later runs require
normal authenticated readiness. Keep the release manual until every value
above exists and one protected dispatch passes. Contract/drop migrations,
production deployment, hosted telemetry/alerting verification, and product
smoke paths remain separate capabilities. Do not dispatch staging until every
protected value in this section exists.

## Inspect without revealing values

```sh
vercel api /v9/projects/provena-web-staging --scope provena1 --raw | jq '{
  name, accountId, framework, rootDirectory, buildCommand, installCommand,
  nodeVersion, sourceFilesOutsideRootDirectory, serverlessFunctionRegion,
  previewDeploymentsDisabled, link, ssoProtection
}'
vercel api /v9/projects/provena-workflows-staging --scope provena1 --raw | jq '{
  name, accountId, framework, rootDirectory, buildCommand, installCommand,
  nodeVersion, sourceFilesOutsideRootDirectory, serverlessFunctionRegion,
  previewDeploymentsDisabled, link, ssoProtection
}'
vercel api /v9/projects/provena-web-staging/domains --scope provena1 --raw | jq '.domains'
vercel api /v9/projects/provena-workflows-staging/domains --scope provena1 --raw | jq '.domains'
vercel api /v10/projects/provena-web-staging/env --scope provena1 --raw | jq '{count: (.envs | length), hiddenProductionEnvCount}'
vercel api /v10/projects/provena-workflows-staging/env --scope provena1 --raw | jq '{count: (.envs | length), hiddenProductionEnvCount}'
gh api repos/provena-eng/provena-os/environments/staging
gh api repos/provena-eng/provena-os/environments/staging/deployment-branch-policies
gh variable list --env staging --repo provena-eng/provena-os
gh secret list --env staging --repo provena-eng/provena-os
```

Expected project roots are `apps/web` and `apps/workflows`; both use
`framework=nextjs`, `nodeVersion=24.x`, region `iad1`, no Git link, and
`ssoProtection.deploymentType=prod_deployment_urls_and_all_previews`. Each
project owns exactly its matching `<project>.vercel.app` production domain.
Listing GitHub values shows names and timestamps, never secret contents.

## Rollback

Never reverse an applied migration or edit migration history. After capturing
both prior IDs, any release failure checks each configured project domain. It
rolls back to the exact prior immutable production deployment only when the
domain still points to this run's candidate, verifies each recovery target, and
resyncs the prior workflow registry when sync was attempted. It refuses to
overwrite an unexpected deployment.

There is one first-release exception. Once Inngest sync has been attempted, the
credential-free workflow bootstrap cannot recreate an unsynced Cloud registry.
Recovery therefore retains the already-verified workflow candidate, retries its
canonical sync, and rolls web back independently. Before sync is attempted, it
can still restore the bootstrap. Every later release has a normal credentialed
workflow predecessor and rolls it back before resyncing.

If automatic recovery fails, manually run `vercel rollback <previous-url> --yes`
for a previously verified production deployment whose runtime range includes
the current schema, then recheck canonical identity, liveness, and authenticated
readiness. When restoring workflows, resync the canonical `/api/inngest` URL
and rerun the infrastructure canary. Record the failed and restored deployment
IDs in the incident timeline.

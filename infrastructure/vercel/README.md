# Vercel staging release

**Status:** Credentialed foundation and dormant-baseline staging releases
completed successfully; both canonical services are live and passed liveness,
authenticated readiness, Inngest registry sync, and the infrastructure canary<br>
**Last verified:** August 30, 2026

This capability owns generic staging deployment infrastructure and applies the
checked migration history, including dormant product tables. Applying those
tables does not activate product behavior or create Auth or Storage resources,
provider settings, business functions, schedules, or product smoke paths.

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
All required Sentry and OTLP variable/secret names are installed.

On August 29, 2026,
[workflow run 33233289031](https://github.com/provena-eng/provena-os/actions/runs/33233289031)
released commit `6c302ee6b6577c85b4fabff3d0be7dca21e30e7c`. It provisioned the hosted
database and found its migrations already current. The release kept the prior
database-independent web bootstrap healthy, verified the prior workflow
runtime, validated both new candidates at schema head, promoted them, synced
the `provena-workflows` Inngest registry, completed the triggerless
infrastructure canary, and passed liveness and authenticated readiness for both
canonical services. GitHub deployment `6152216090` reported success at
`2026-08-29T04:18:22Z`. Both public `/api/health` endpoints were rechecked
afterward and return exact `200 { "status": "ok" }`.

That August 29 run proves only the earlier generic database foundation. It
predates the dormant V1 product-schema migration and remains the historical
foundation-release record.

On August 30, 2026,
[workflow run 33292341368](https://github.com/provena-eng/provena-os/actions/runs/33292341368)
released [PR #123](https://github.com/provena-eng/provena-os/pull/123) at exact
`main` merge SHA `6370055713d54047f7fdeef06e8b4e123a4e6b36`. It ran from
`2026-08-30T04:22:18Z` through successful completion at
`2026-08-30T04:28:37Z`; GitHub deployment `6163143769` reported success. The
release applied and verified database window
`20260827114317..20260830020852`, rechecked the unchanged serving deployments,
and validated candidates declaring `20260828111059..20260830020852`. Workflow
deployment `dpl_BsqtJynAi8JMseJjAYHKWHFGpoAp` and web deployment
`dpl_J1VY8TfYin1yiQgGB4ows35pioWk` became canonical after identity, preflight,
build, migration, hosted verification, candidate checks, promotions, Inngest
registry sync, the infrastructure canary, liveness, and readiness all passed.
Production was untouched.

This second run makes the empty, default-deny V1 tables available in hosted
staging. It does not activate Auth, runtime table access, product persistence,
provider calls, business workflows, or real mutations; those remain
feature-owned vertical slices.

The recorded credential-free bootstrap IDs are retained as historical
first-release evidence; they are no longer the deployments behind the canonical
domains. They contained no database, Inngest, provider, or observability
credentials.

## Installed protected values and rotation

The GitHub `staging` environment contains these required secrets:

- `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_WEB_PROJECT_ID`, and
  `VERCEL_WORKFLOWS_PROJECT_ID`;
- `SUPABASE_ACCESS_TOKEN`;
- `DIRECT_URL`, `WEB_DATABASE_URL`, and `WORKER_DATABASE_URL`;
- one generated `HEALTHCHECK_TOKEN` of at least 64 characters;
- one generated `INTERNAL_SERVICE_TOKEN` of at least 32 characters, forwarded
  to both deployables (not yet installed; the release preflight requires it
  before the next staging release);
- staging `INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY`, and
  environment-scoped `INNGEST_API_KEY`;
- `SENTRY_AUTH_TOKEN`, `SENTRY_WEB_DSN`, `SENTRY_WORKFLOWS_DSN`,
  `SENTRY_WEB_OTLP_HEADERS`, and `SENTRY_WORKFLOWS_OTLP_HEADERS`.

`INNGEST_SIGNING_KEY_FALLBACK` is intentionally absent and is added only while
rotating a signing key. `INSTANTLY_API_KEY` and `INSTANTLY_WEBHOOK_SECRET` are
an optional pair added once the Instantly workspace issues the key. The
nonsecret `INSTANTLY_PROVIDER_EXECUTION_ENABLED` variable stays absent/blank for
provider-free releases; only exact `1` permits any outbound Instantly adapter,
so the stored secret can remain installed without causing probes or other
network activity. The narrower Sending gates do not bypass it. The
environment also contains these exact Sentry
variables:

- `SENTRY_ORG`;
- `SENTRY_WEB_PROJECT` and `SENTRY_WORKFLOWS_PROJECT`;
- `SENTRY_WEB_OTLP_TRACES_ENDPOINT` and `SENTRY_WORKFLOWS_OTLP_TRACES_ENDPOINT`.

An Inngest organization owner selected the `staging` custom environment and
issued its runtime/API keys. An authorized Sentry owner supplied the project,
DSN, OTLP, and release values accepted by the checked release. The authenticated
local Inngest CLI is not a Cloud provisioning identity, and the current local
`sentry-cli` token has only `org:ci`; `sentry-cli organizations list` returns
`403`, so it cannot inventory, verify, or administer those projects. Do not use
fake telemetry values during rotation. The successful release does not by
itself prove telemetry delivery, symbolication, alerting, or retention.

Replace or rotate values directly through protected prompts so they do not
enter shell history:

```sh
gh secret set VERCEL_TOKEN --env staging --repo provena-eng/provena-os
gh secret set VERCEL_ORG_ID --env staging --repo provena-eng/provena-os
gh secret set VERCEL_WEB_PROJECT_ID --env staging --repo provena-eng/provena-os
gh secret set VERCEL_WORKFLOWS_PROJECT_ID --env staging --repo provena-eng/provena-os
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
the project inventory is confirmed or changed. The release maps `SENTRY_WEB_DSN` to both
web `SENTRY_DSN` and `NEXT_PUBLIC_SENTRY_DSN`; there is no separate GitHub
`NEXT_PUBLIC_SENTRY_DSN` value.

Do not copy interactive Vercel/Supabase refresh credentials into GitHub. Record
credential ownership and expiry in the company password manager/infrastructure
inventory.

## Release

[`deploy-staging.yml`](../../.github/workflows/deploy-staging.yml) runs only for
an explicit manual dispatch of `main`, through one non-cancelling
`release-staging` lock. It:

0. requires successful `CI` and `Database` push runs for its exact `main` SHA;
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

The first credentialed staging bootstrap has been consumed. Every future
staging dispatch must use `bootstrap_foundation=false`; the separately reviewed
non-empty contract bridge below reuses the recorded database-independent
artifacts without reopening bootstrap authorization. Keep the release manual.
Contract/drop migrations, production deployment, hosted telemetry/alerting
verification, and product smoke paths remain separate capabilities.

### Empty staging contract upgrade

The ordinary additive release deliberately refuses a transition when the
serving runtime's maximum is older than the target database runtime floor. For
an unused staging environment only, the manual
`empty_staging_contract_upgrade=true` input supports a closed list of exact,
reviewed transitions without resetting data or lowering a recorded floor.

The first recorded exception advanced hosted head/floor
`20260904040000`/`20260827114317` to head/floor
`20260906070000`/`20260904200000`. The September 14 exception advances that
exact hosted head/floor pair to head `20260915070000` and floor
`20260908022000`. A different source head, source floor, target head, or target
floor is refused; a later contract advance does not inherit either
authorization.

Before dispatch, configure the exact staging Auth origin and callback and the
checked Before User Created hook. Keep every Auth sign-in provider disabled.
The release verifies that configuration and refuses any Auth user or identity,
Member, Company, Role, sending domain/mailbox, job, outbox event, webhook inbox
entry, or AI run. It checks emptiness again inside the provisioner immediately
before the migration sequence. This exception is unavailable in production.

Both candidates are built before migration. The usual candidate and canonical
readiness, exact registry, and canary checks still run. The old serving-runtime
compatibility checks are replaced by the explicit closed, empty staging
preflight. Once migrations start, recovery is forward only: retain applied
migrations and any promoted candidate, keep sign-in closed, correct the failure,
and rerun the same release. An old incompatible deployment is never presented
as a usable rollback target. No memberships or product work may be admitted
until the entire release succeeds.

The corresponding owner commands are
`pnpm db:hosted:provision -- staging --verify-empty-staging-upgrade` (read-only)
and `pnpm db:hosted:provision -- staging --apply-empty-staging-upgrade` (the
protected release's mutation path). They retain exact project, organization,
region, TLS, checked migration inventory, and runtime-login verification.

Staging fixture tests run in the disposable database of the exact-SHA `Database`
CI job. The hosted provisioner verifies migration history, schema compatibility,
and runtime permissions/connections; it does not run fixture-writing pgTAP
suites against shared staging. Those suites intentionally assert fresh seed
state, which differs from an environment with activated prompts and admitted
operators. Production release runs that same pgTAP suite against a disposable
local Supabase instance before hosted provisioning. The hosted provisioner
verifies the live migration history, schema compatibility, and runtime
permissions/connections without running fixture tests against live data.

### Non-empty staging contract bridge

The September 14 staging database contains operator and business rows, so it
must not use the empty-staging exception and must never be reset. The manual
`staging_contract_bridge=true` input owns one exact maintenance transition from
hosted head/floor `20260906070000`/`20260904200000` to
`20260915070000`/`20260908022000`. It requires
`bootstrap_foundation=false`, `empty_staging_contract_upgrade=false`, closed
Auth providers, and the recorded database-independent web and workflow
deployment IDs. Production cannot select the mode.

Before changing traffic, the workflow builds both current candidates, verifies
the exact hosted source contract without checking for emptiness, and proves the
two retained bridge artifacts expose only their recorded liveness behavior.
It then promotes the workflow bridge followed by the web bridge, which pauses
database-dependent application and worker behavior while preserving every
hosted row. Only after both canonical domains resolve to those exact deployment
IDs does `--apply-staging-contract-bridge` apply the forward migration history.
The ordinary candidate readiness, workflow registry, canary, and final web
cutover checks still follow.

The bridge is forward-recovery only once migration starts. On failure, retain
the database-independent canonical deployment or a verified compatible current
candidate, preserve all migrations and data, keep Auth closed, correct the
failure, and rerun the exact `main` revision with the bridge input. The
provisioner accepts only checked migration revisions and the finite compatibility
floors encountered inside this one transition, so an interrupted migration can
resume without broadening the initial source authorization. Do not route the
September 7 applications back to an advanced database.

When both staging Strategy gates are `1`, the empty upgrade also requires an
OpenAI key and activates the reviewed generation v5 and agent v2 prompts after
the applications pass their hosted checks. The
[staging prompt command](../../scripts/infrastructure/activate-staging-strategy-prompts.ts)
reuses the local lifecycle planner's exact IDs, versions, schema/template hashes,
row locks and immutable lifecycle rules. It changes only activation/retirement
timestamps, refuses retired or mismatched target prompts, and makes no provider
call. New prompt definitions still require migrations. Ordinary releases do not
implicitly activate prompts.

After release, admit the requested operators, verify the Google client's exact
Supabase callback, enable Google alone, and run the feature-owned synthetic
journey. Release readiness and the infrastructure canary do not prove Google
login or AI output quality.

## Scoped Sending staging maintenance

The separate `scoped_sending_contract_bridge` input was reviewed for the exact
`20260914020000` / `20260908022000` to `20260923120000` / `20260920150000`
transition. That reviewed path includes the original scoped-Sending boundary,
the five subsequent Sourcing chat/profile revisions and the Slack channel and
delivery-recovery revisions, which keep the `20260920150000` floor. It is staging-only,
defaults off, and cannot be combined with the historical bridge, empty upgrade
or bootstrap inputs. Source readiness, canonical/bridge identities, closed
Auth and positive Sending/provider gates, and archived Inngest admission are
checked before migration. The provisioner accepts only checked revisions and
their reviewed intervening floors on retry. The merged path now includes the
`20260923073824` runtime floor, so the provisioner refuses this historical
bridge until a new transition is explicitly reviewed.

The [scoped staging runbook](../../docs/plans/scoped-sending-staging.md) owns
backup/restore proof, cancellation and completed-step evidence, compatible
forward recovery, and the distinct live acceptance journeys. The archived
app check does not establish that running work stopped; a canonical alias
change does not retire immutable worker endpoints. Do not dispatch before
those existing maintenance requirements have actual evidence. No production
transition is added.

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

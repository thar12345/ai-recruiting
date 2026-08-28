# Vercel staging web deployment

**Status:** The staging web project, canonical liveness-only deployment,
protected GitHub environment, authenticated readiness gate, and additive
schema-release protocol are available; hosted readiness and automated releases
are pending the remaining protected credentials<br>
**Last verified:** August 28, 2026

This capability deploys only the existing `apps/web` application. It does not
create the absent workflow deployable, Inngest functions, provider settings,
Auth or Storage objects, product tables, or product smoke paths.

## Live inventory

The Provena Vercel team owns `provena-web-staging`. Its production target is the
Provena staging environment, not the customer production environment. The
project has:

- Root Directory `apps/web` with source outside the directory enabled for the
  monorepo packages;
- Next.js framework detection, Node.js `24.x`, and North Virginia function
  region `iad1`;
- preview deployments disabled and no Git repository connection, so Git pushes
  cannot bypass the protected release workflow; authorized team operators retain
  manual deployment access for bootstrap and recovery;
- Standard Vercel Deployment Protection: generated candidate URLs remain
  protected while the promoted production alias stays public for liveness and
  future provider callbacks;
- the frozen install and root `pnpm build` contracts from
  [`vercel.json`](../../apps/web/vercel.json).

The project currently has no persistent custom runtime environment values. The
checked release supplies only `APP_ENV`, `APP_VERSION`, `DATABASE_URL`, and
`HEALTHCHECK_TOKEN` to each candidate deployment. Do not preload provider
secrets.

The GitHub `staging` environment has one exact custom deployment branch policy
for `main`. It currently stores the known Supabase organization, project, and
region plus the canonical web origin as variables and the Vercel organization
and web-project identifiers as secrets. Its nonsecret
`VERCEL_WEB_BOOTSTRAP_DEPLOYMENT_ID` records the one live database-independent
bootstrap allowed by the first protected release. Values remain in the
platform inventory rather than source control. The canonical `/api/health`
contract has one live bootstrap promotion and returns
`200 { "status": "ok" }` without Vercel login.

The environment still needs these secrets before the checked workflow can run:

- `SUPABASE_ACCESS_TOKEN`;
- `DIRECT_URL`, `WEB_DATABASE_URL`, and `WORKER_DATABASE_URL`;
- `HEALTHCHECK_TOKEN`;
- `VERCEL_TOKEN`, created as an expiring access token scoped to the Provena
  team, the narrowest scope available on the current plan.

Do not copy a short-lived interactive CLI session or refresh token into GitHub.

Create the Vercel token from the Vercel account token page with the Provena team
scope and an explicit expiry. Enter platform-provided values directly into
GitHub's encrypted environment-secret prompt, and pipe a newly generated
32-byte readiness token directly to GitHub so none enter shell history:

```sh
gh secret set VERCEL_TOKEN --env staging --repo provena-eng/provena-os
gh secret set SUPABASE_ACCESS_TOKEN --env staging --repo provena-eng/provena-os
gh secret set DIRECT_URL --env staging --repo provena-eng/provena-os
gh secret set WEB_DATABASE_URL --env staging --repo provena-eng/provena-os
gh secret set WORKER_DATABASE_URL --env staging --repo provena-eng/provena-os
openssl rand -hex 32 | gh secret set HEALTHCHECK_TOKEN --env staging --repo provena-eng/provena-os
gh variable set VERCEL_WEB_BOOTSTRAP_DEPLOYMENT_ID --env staging --repo provena-eng/provena-os
```

Record token ownership and expiry in the company password manager/infrastructure
inventory. The Vercel CLI login available on an operator workstation is not a
substitute for this automation identity.

## Release

[`deploy-staging.yml`](../../.github/workflows/deploy-staging.yml) runs only for
an explicit manual dispatch of `main`, enforced by the environment's exact
branch policy, with one non-cancelling staging concurrency group. It:

1. installs the frozen repository and resolves the exact Vercel project;
2. reads the checked database/runtime windows and builds the web deployable
   through the root contract before database mutation;
3. captures the currently serving deployment ID and proves its runtime range
   overlaps the target database window;
4. preflights, provisions, and verifies the generic hosted database through
   `pnpm db:hosted:provision -- staging`, then proves the same deployment is
   still canonical and compatible with the expanded schema;
5. uploads a production-target candidate with only the four readiness runtime
   values and without assigning the canonical domain;
6. checks the protected candidate liveness and authenticated database/schema
   readiness with `vercel curl` before promotion;
7. promotes it, waits until the canonical origin resolves to that exact
   deployment, and repeats public liveness plus bearer-authenticated readiness;
8. records the immutable Git SHA, prior/candidate deployment IDs, database
   window, runtime ranges, origin, and results in the GitHub job summary.

The live no-bypass ruleset currently requires the `Verify` pull-request check.
The database workflow runs in the stacked database-CI change, but add its
`Database foundation` context to the ruleset immediately after that workflow
reaches `main` and before this deployment change can merge. The release job does
not duplicate either check. Keep release dispatch manual until every protected
secret above is present and one manual release passes. The first credentialed
run may enable the `bootstrap_foundation` dispatch input because the workflow
requires the recorded bootstrap deployment ID and the hosted preflight accepts
only an empty, legacy-foundation, or already-current compatible database.
Subsequent additive migrations use the normal path. Do not advance the
compatibility floor until a separate contract-release capability exists. The
release gate is deliberately infrastructure readiness only; it
creates no authenticated product smoke path or general observability stack.

## Inspect without revealing values

```sh
vercel api /v9/projects/provena-web-staging --scope provena1 --raw | jq '{
  id,
  name,
  accountId,
  framework,
  rootDirectory,
  buildCommand,
  installCommand,
  nodeVersion,
  sourceFilesOutsideRootDirectory,
  serverlessFunctionRegion,
  previewDeploymentsDisabled,
  link,
  ssoProtection
}'
gh api repos/provena-eng/provena-os/environments/staging
gh api repos/provena-eng/provena-os/environments/staging/deployment-branch-policies
gh variable list --env staging --repo provena-eng/provena-os
gh secret list --env staging --repo provena-eng/provena-os
```

Expected Vercel project properties are `rootDirectory=apps/web`,
`framework=nextjs`, `nodeVersion=24.x`, and region `iad1`; its Git link is
absent and `ssoProtection.deploymentType` is
`prod_deployment_urls_and_all_previews`. Expected GitHub deployment branches
contain only the exact `main` branch. Secret-listing commands show names and
timestamps, never values.

## Rollback

Do not reverse an applied migration or edit migration history. If the web
candidate fails, it is never promoted. If the canonical check fails after
promotion, use `vercel rollback` with the previously verified deployment whose
supported schema range includes the current revision. Then prove the canonical
origin resolves to that exact deployment, rerun liveness and authenticated
readiness, and record both deployment IDs in the incident timeline. A deployment
that has already served production traffic cannot be promoted again.

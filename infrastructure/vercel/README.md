# Vercel staging web deployment

**Status:** The staging web project, canonical liveness-only deployment, and
protected GitHub environment are provisioned; automated releases are pending
the remaining protected credentials<br>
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

The project currently has no custom runtime environment values because the
existing liveness-only shell consumes none. Add only variables consumed by an
implemented readiness or product capability; do not preload provider secrets.

The GitHub `staging` environment has one exact custom deployment branch policy
for `main`. It currently stores the known Supabase organization, project, and
region plus the canonical web origin as variables and the Vercel organization
and web-project identifiers as secrets. Values remain in the platform inventory
rather than source control. The canonical `/api/health` contract has one live
bootstrap promotion and returns `200 { "status": "ok" }` without Vercel login.

The environment still needs these secrets before the checked workflow can run:

- `SUPABASE_ACCESS_TOKEN`;
- `DIRECT_URL`, `WEB_DATABASE_URL`, and `WORKER_DATABASE_URL`;
- `VERCEL_TOKEN`, created as an expiring access token scoped to the Provena
  team, the narrowest scope available on the current plan.

Do not copy a short-lived interactive CLI session or refresh token into GitHub.

Create the Vercel token from the Vercel account token page with the Provena team
scope and an explicit expiry. Enter every value directly into GitHub's encrypted
environment-secret prompt so it does not enter shell history:

```sh
gh secret set VERCEL_TOKEN --env staging --repo provena-eng/provena-os
gh secret set SUPABASE_ACCESS_TOKEN --env staging --repo provena-eng/provena-os
gh secret set DIRECT_URL --env staging --repo provena-eng/provena-os
gh secret set WEB_DATABASE_URL --env staging --repo provena-eng/provena-os
gh secret set WORKER_DATABASE_URL --env staging --repo provena-eng/provena-os
```

Record token ownership and expiry in the company password manager/infrastructure
inventory. The Vercel CLI login available on an operator workstation is not a
substitute for this automation identity.

## Release

[`deploy-staging.yml`](../../.github/workflows/deploy-staging.yml) runs only for
an explicit manual dispatch of `main`, enforced by the environment's exact
branch policy, with one non-cancelling staging concurrency group. It:

1. installs the frozen repository and resolves the exact Vercel project before
   any database mutation;
2. provisions and verifies the generic hosted database through
   `pnpm db:hosted:provision -- staging`;
3. builds the web deployable through the root contract, including deterministic
   Prisma generation;
4. uploads a production-target candidate without assigning the canonical
   domain;
5. checks the protected candidate with authenticated `vercel curl`, promotes
   it, waits until the canonical origin resolves to that exact deployment, and
   checks the public canonical `/api/health` origin;
6. records the immutable Git SHA, deployment URL, origin, and health result in
   the GitHub job summary.

The live no-bypass ruleset currently requires the `Verify` pull-request check.
The database workflow runs in the stacked database-CI change, but add its
`Database foundation` context to the ruleset immediately after that workflow
reaches `main` and before this deployment change can merge. The release job does
not duplicate either check. Keep release dispatch manual until every protected
secret above is present and one manual release passes; then add the `main` push
trigger in a reviewed change. The current smoke test is intentionally
liveness-only; authenticated database readiness belongs to the separate neutral
observability/health capability.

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
promotion, promote the previously verified deployment whose supported schema
range includes the current revision, then rerun both liveness checks and record
the deployment IDs in the incident timeline.

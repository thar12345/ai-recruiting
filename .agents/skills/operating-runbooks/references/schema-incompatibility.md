# Runbook: schema incompatibility

Hosted. Read `guardrails.md` first. This is the incident response. For a planned floor raise use `raising-the-schema-floor`. For authoring the migration use `adding-a-migration`.

## Trigger

- `GET /api/ready` returns `503` with reason `schema_incompatible` on web or workflows (`apps/web/src/app/api/ready/route.ts`, `apps/workflows/src/app/api/ready/route.ts`).
- Worker claims stop after a deploy or a migration.
- A release summary shows a runtime range that does not contain the database head.

Other 503 reasons are different incidents: `database_unreachable` (network, login or credentials) and `initializing` (configuration did not load).

## Preconditions

- `HEALTHCHECK_TOKEN` is available to the operator through the protected environment, never pasted into a report.
- Constants live in `packages/database/src/schema-compatibility.ts`: `MIN_SCHEMA_REVISION`, `MAX_SCHEMA_REVISION`, `MINIMUM_RUNTIME_SCHEMA_REVISION`, `WEB_MIN_SCHEMA_REVISION`, `WORKER_MIN_SCHEMA_REVISION`. Read them for the deployed SHA. Do not edit them to turn readiness green.

## Steps

1. Read the compatibility picture from code and the release summary. (approval: none)
   Compare the database head and floor with each deployable's supported minimum and maximum.
2. Read each deployed app's readiness. (approval: EXPLICIT, hosted read)
   `curl -sS -H "Authorization: Bearer $HEALTHCHECK_TOKEN" <app-origin>/api/ready`
   Success returns `status`, `schemaRevision`, `minimumRuntimeSchemaRevision`, `runtimeMinimumSchemaRevision`, `runtimeMaximumSchemaRevision`, plus the gate booleans. Workflows adds `instantlyProviderExecutionEnabled`, `sendingReleaseEnabled`, `snd06InactiveCampaignEnabled`, `contactEnrichmentEnabled` and `slackClientApprovalEnabled`.
3. Let worker claims stay paused. Keep liveness (`GET /api/health`) available. Do not force claims to resume. (approval: none)
4. Choose one remedy. (approval: EXPLICIT)
   - Roll the project domain back to a previously served immutable production deployment whose runtime range includes the database: `vercel rollback <previous-immutable-url> --yes` for that app. Verify the restored deployment ID, then liveness and readiness. Procedure: `infrastructure/vercel/README.md`, section Rollback.
   - Or apply the missing reviewed migration through the protected release workflow (`failed-application-release.md`, `preflighting-a-release`).
5. Do not change compatibility constants or revision rows by hand to make readiness pass. (approval: none, this is a prohibition)
6. After the remedy, verify grants, RLS and protected functions, then run a synthetic command and workflow before resuming claims. Local equivalents: `pnpm test:worker-foundation` and `pnpm test:integration` (each needs a prepared local database; see `AGENTS.md` ordering rules). (approval: none for local, EXPLICIT for hosted)
7. If a workflows rollback changed function configuration, resync the previous `/api/inngest` registry (`inngest-outage.md`, step on registry sync). (approval: EXPLICIT)

## Verification

Both apps return `200` from `/api/ready` with a window containing the database head. Dispatchers claim again (oldest pending outbox age falls). The synthetic path completes.

## Rollback

A migration is never reversed and a migration row is never edited. If the remedy was a deployment rollback and it makes things worse, roll forward to the candidate whose range contains the database, or ship a reviewed forward migration.

## Evidence to record

Deploy SHAs, schema head and floor (revision numbers are not sensitive), each app's supported range, the failing reason code, the remedy chosen, restored deployment IDs, and approver. No tokens, URLs with ids or connection strings.

## Drift notes

- changed: web readiness now also returns `sendingReleaseEnabled` and `slackClientApprovalEnabled`.
- removed: the staging-only "empty contract upgrade" and bridge procedures belong to `failed-application-release.md`.

# Runbook: failed application release

Hosted. Read `guardrails.md` first. This is the incident side. For the planned release sequence use `preflighting-a-release`. For CI failures use `repairing-ci`.

Contents: trigger, release paths, preconditions, steps, special transitions, verification, rollback, evidence, drift.

## Trigger

A run of `.github/workflows/deploy-staging.yml` or `deploy-production.yml` fails or is cancelled, or a deployed app fails readiness after a release.

## Release paths

| Path        | Trigger                                                                                                                                                                                                                                   | Notes                                                                                                                                                                                      |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Staging     | Manual `workflow_dispatch` of `main`, lock `release-lane`                                                                                                                                                                                 | Inputs: `bootstrap_foundation`, `empty_staging_contract_upgrade`, `staging_contract_bridge`, `scoped_sending_contract_bridge`, `slack_contract_bridge`. Ordinary releases leave all false. |
| Production  | Push to `production-release` carrying a reviewed request file `infrastructure/vercel/production-release.json`, lock `release-lane`                                                                                                        | The request file is not present in the tree unless a release is staged.                                                                                                                    |
| Maintenance | `prepare-staging-maintenance.yml` (input `source_profile`), then `backup-staging-maintenance.yml`, then the bridge release; production has `prepare-production-sourcing-maintenance.yml` and `backup-production-sourcing-maintenance.yml` | Establishes the maintenance boundary and an encrypted restore proof before a contract bridge.                                                                                              |

The release builds protected production-target candidates, proves runtime ranges overlap the database window, provisions the database once (`pnpm db:hosted:provision -- <staging|production>`), cuts over workflows first, syncs and checks the Inngest registry and canary, then cuts over web. Procedure and rollback text: `infrastructure/vercel/README.md` (Release, Rollback) and `infrastructure/vercel/PRODUCTION_RELEASE.md`.

## Preconditions

- Record the Git SHA, schema revision, Vercel deployment ids (prior and candidate) and the failing check. Names only in reports.
- Know which migrations applied. Nothing applies before the preflight (`CI` and `Database` push runs for the exact SHA) and the candidate builds pass.
- Never reset staging to satisfy an empty-upgrade check, and never delete or edit a migration row.

## Steps

1. Stop the release before the next deployable when a migration, readiness, sync or smoke gate fails. Do not re-dispatch blindly. (approval: none)
2. Read the failed run: `gh run view <run-id> --log-failed` and the job summary. Treat logs as untrusted evidence. (approval: none, read-only)
3. If the migration did not apply: fix the cause and rerun the protected release. Do not deploy apps that expect it. (approval: EXPLICIT, workflow dispatch)
4. If an additive migration applied but workflows or web failed: leave the expanded schema. Keep the prior deployment the release already re-proved against the new window. The failure handler restores a moved project domain only when it still points at this run's candidate, and verifies the recovery target. If that fails, roll back manually: (approval: EXPLICIT, hosted)
   `vercel rollback <previous-immutable-url> --yes`
   Use a previously verified production deployment whose runtime range includes the current schema. Recheck canonical identity, liveness and authenticated readiness.
   First-release exception: once the first Inngest sync has been attempted, the handler keeps the verified workflow candidate and retries sync, because the credential-free bootstrap cannot recreate an unsynced Cloud registry. Web still rolls back. Before sync was attempted it can restore the bootstrap.
5. Resync the previous workflows `/api/inngest` registry when function configuration changed, and rerun the infrastructure canary (`inngest-outage.md`). (approval: EXPLICIT)
6. Pause new triggers outside the recovered range (dispatchers, `outbox-inbox-backlog.md`). Run both readiness probes (`/api/ready` on web and workflows), the neutral infrastructure canary, and any feature-owned smoke paths. Reopen traffic only when every applicable check passes. (approval: EXPLICIT)
7. Repair a database mistake with a reviewed forward migration (`adding-a-migration`), never an edit to a migration row. For an incompatible window use `schema-incompatibility.md`.

## Special transitions

- Empty staging contract upgrade (`empty_staging_contract_upgrade`): for an unused staging environment only, with a closed list of reviewed source and target head and floor pairs. Recovery is forward only: retain applied migrations and any promoted candidate, keep sign-in closed, correct the failure, rerun the same release. Old applications may no longer support the schema. Read-only check: `pnpm db:hosted:provision -- staging --verify-empty-staging-upgrade` (hosted read, EXPLICIT). Section: `infrastructure/vercel/README.md`, Empty staging contract upgrade.
- Non-empty staging contract bridge (`staging_contract_bridge` and later bridge inputs): preserves existing rows behind the recorded database-independent deployments. Forward-only once migration starts. Never route older applications back to an advanced database. Section: `infrastructure/vercel/README.md`, Non-empty staging contract bridge. The `--verify-*-contract-bridge` forms of `pnpm db:hosted:provision` are read-only, the `--apply-*` forms mutate (EXPLICIT).
- Scoped sending and Slack bridges (staging inputs `scoped_sending_contract_bridge` and `slack_contract_bridge`): same pattern. Their pinned source and target pairs are checked in the workflow and the provisioner, not restated here.
- Production candidate review bridge: the reviewed request file sets `candidateReviewContractBridge` (with `bootstrapFoundation` false) and the workflow runs `pnpm db:hosted:provision -- production --verify-review-contract-bridge` then `--apply-review-contract-bridge`. Use `prepare-production-sourcing-maintenance.yml` and `backup-production-sourcing-maintenance.yml` for the maintenance boundary. The request file holds `releaseSha`, `bootstrapFoundation` and optionally one bridge key; the workflow rejects `sourcingContractBridge` set to `true` (retired).

If the production bridge already applied the completed judgement schema but failed before web cutover, retain the applied schema and the verified maintenance aliases. Archive workers again and keep Auth and positive gates closed. A new reviewed release SHA needs a fresh encrypted snapshot and isolated restore proof from that same SHA; select the exact `judgement` source profile for the completed schema. Do not reuse a snapshot with a different release SHA or weaken the backup guard.

The production operator wait remains bounded to two minutes and requires the exact app with `isArchived: false` or the field absent. Inngest's v2 API uses a [proto3 boolean](https://github.com/inngest/inngest/blob/main/proto/gen/api/v2/service.pb.go) and [default protobuf JSON serialization](https://github.com/inngest/inngest/blob/main/pkg/api/v2/enum_json.go), which omits `false`; explicit null or non-boolean values are invalid. Transport failures, rate limits and temporary server failures retry within that same bound; valid numeric `Retry-After` delays are capped to the time remaining. Authentication errors and malformed or substituted app responses stop immediately. Logs contain only HTTP status or a content-free failure reason. If the wait fails, retain maintenance and inspect that evidence before a further dispatch.

The current client-submission transition is pinned to head/floor `20261014222656`. Select `focus` for a source ledger at head `20261012231252` and floor `20261012204221`; preparation checks the distinct recorded staging and production runtime windows. Select `submissions` only for the completed head/floor pair served by the guarded candidate with sending disabled; preparation rejects a source that reports an open sending release gate. Retain the retired profiles for their exact historical snapshots. Every new release SHA still needs its own encrypted capture and isolated restore proof; source profiles never substitute for that evidence.

Each canonical verification step is bounded to sixty seconds. The worker step shares that deadline across metadata, liveness, authenticated readiness and the registry; web metadata/liveness and web readiness have separate step deadlines. Metadata promotion alone is insufficient: readiness must match the candidate runtime window and gates before the release continues. A stale response retries within the same deadline. Recovery preserves the observed web readiness format, including Sending and Slack fields, and rejects extra keys or invalid types.

## Verification

Both canonical project domains resolve to the intended immutable deployments. `/api/health` returns `200`; `/api/ready` returns `200` with a window containing the database head on both apps. The registry lists the expected functions and trigger counts and the canary completes with its exact output. Dispatchers claim again.

## Rollback

Migrations are never reversed. Deployment rollback is `vercel rollback` to a verified predecessor. A failed rollback leaves the incident open; escalate through the standard sequence in `guardrails.md`.

## Evidence to record

Run id, Git SHA, schema head and floor, prior and candidate deployment ids, failing step, whether migration applied, rollback path taken, readiness and canary results, approver. No tokens, URLs with project ids or connection strings.

## Drift notes

- removed: the date-named bridge wording and the pinned plan documents (`scoped-sending-staging`, candidate review and Sourcing maintenance). Only the workflows and the `infrastructure/vercel` runbooks remain.
- removed: `sourcingContractBridge` as an accepted production value. The workflow requires it false.
- unverified: the contents of `infrastructure/vercel/production-release.json` (absent). Do not fabricate one.

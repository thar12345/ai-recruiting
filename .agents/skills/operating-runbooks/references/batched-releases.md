# Batched releases

## Trigger

Activate automated staging-to-production batches, pause releases for maintenance,
or repair a blocked batch. The state machine is
`scripts/infrastructure/release-batches.ts`.

## Preconditions

- The reviewed automation PR is merged to `main`. Run commands from the matching
  reviewed checkout with the repository-pinned Node version and authenticated `gh`.
- No new token is required by Actions. The controller uses scoped `GITHUB_TOKEN`.
- Staging and production have successful baseline deployment workflow runs.
- An authorized operator owns environment-policy and repository-variable changes.
- Never print secrets, dump application data, send outreach or select a schema
  bridge as a release-health test.
- `RELEASE_BATCHES_ENABLED` is a repository-level variable (`--repo`), not a
  `production` or `staging` environment variable. Never create an environment
  copy: `vars.RELEASE_BATCHES_ENABLED` would read it instead of the repository value.
- Close a runtime gate (`SENDING_RELEASE_ENABLED`, `TRIAGE_REPLY_SEND_ENABLED`,
  `SLACK_CLIENT_APPROVAL_ENABLED` and the other `*_ENABLED` flags) by deleting
  the environment variable: `gh variable delete <NAME> --env <environment>`.
  The runtime accepts only `1` or unset, so production deploy preflight rejects
  `0`. Record which gates were set before closing them.

## Steps

1. **approval: none.** Inspect exact CI and Database results and the complete diff.
   Read the `Release batches` workflow runs and the newest `release-batch`
   deployment statuses. Record SHA, deployment ID and run links only.
2. **approval: EXPLICIT.** Prepare candidate branch policies without enabling
   releases: `bash scripts/infrastructure/configure-release-batches.sh prepare`.
   This adds `release-candidate/*` to the existing staging and production policies.
   It requires automation to be paused and no deployment job to be pending.
3. **approval: EXPLICIT.** Activate with
   `bash scripts/infrastructure/configure-release-batches.sh activate`.
   The script compares the local reviewed automation files with main, refuses
   pending deployment jobs, preserves custom environment protections, removes the
   legacy production branch policy, verifies exact candidate policies, sets the
   repository variable `RELEASE_BATCHES_ENABLED` to `1` and dispatches a tick.
4. **approval: EXPLICIT.** Pause future transitions with
   `gh variable delete RELEASE_BATCHES_ENABLED --repo provena-eng/provena-os`.
   This does not cancel an already executing deployment. Wait for it to finish.
5. **approval: EXPLICIT.** For maintenance on a held batch, dispatch
   `gh workflow run release-batches.yml --ref main -f operation=stop -f release_batch=<batch-id>`.
   It requires the gate to be paused and records `operator_stopped`. Pending
   children cannot claim a stopped batch. Do not cancel a migration mid-flight.
6. **approval: none.** Inspect the failed job and canonical readiness. Follow the
   failed-application-release or schema-incompatibility runbook for repair.
7. **approval: EXPLICIT.** Perform the concrete reviewed manual repair. Manual
   deploy and maintenance guards allow repair only when no batch exists, or when
   the batch is blocked and automation is paused. The reviewed LinkedIn path uses
   `release-candidate/<full-source-sha>` without changing the production environment
   policy. The branch must equal the current green main commit. Dispatch production
   preparation and snapshot with `source_profile=linkedin` on that same candidate;
   after successful staging, snapshot and restore proof, dispatch
   `deploy-production.yml` with `linkedin_production_bridge=true` and no release batch.
   All closed-gate, drain, maintenance, target and backup checks still apply.
   Closed gates are unset environment variables, not `0`.
   After the bridge succeeds, restore the approved environment gate settings (set
   each recorded gate back to `1`; leave the others unset) and
   redeploy staging normally at the same source. Then dispatch production on the
   same candidate with `restore_outreach_gates=true`, `linkedin_production_bridge=false`
   and no release batch. This requires successful production release proof for that
   candidate and uses the ordinary compatibility checks. Verify the effective runtime
   gates before restoring Auth and release automation; changing GitHub variables alone
   does not change the already deployed runtime.
   Other legacy maintenance paths require separate approval to change their branch
   policy; do not broaden access as part of Outreach maintenance.
8. **approval: EXPLICIT.** After repair and after all children have finished,
   dispatch `gh workflow run release-batches.yml --ref main -f operation=acknowledge -f release_batch=<batch-id>`.
   This closes the exact blocked record. It does not retry or undo provider effects.
9. **approval: EXPLICIT.** Resume by setting `RELEASE_BATCHES_ENABLED` to `1` and
   dispatching `gh workflow run release-batches.yml --ref main -f operation=tick`.
   Resume an unfailed paused batch without acknowledgment to preserve its identity.
   A stale health window restarts automatically.

## Verification

- The controller admits only exact green main commits and one candidate at a time.
- Staging remains on the candidate while observations accumulate for two hours.
- Vercel canonical metadata and Inngest app version match the candidate SHA.
- Production receives that SHA even if newer merges wait on main.
- GitHub records `complete` only after the production deployment workflow succeeds.
- A failed or ambiguous child blocks admission and opens one sanitized GitHub issue.
- One observer runner collects the full window under the release lane lock.
- Child workflows queue the controller before hosted effects; the shared lock holds it until conclusion.
- The schedule recovers missing callbacks; it does not time the observation window.
- Runner queue delays can extend release latency; they never satisfy missing observations.

## Rollback

Pause automation first. Do not delete ledger records or rerun a claimed child.
Use the reviewed application rollback only when its runtime is schema-compatible.
Migrations recover forward. Removing candidate branch policies disables automated
job access but does not stop running apps or reverse deployments. Preserve the
batch ID, prior production SHA and relevant deployment IDs for repair.

## Evidence to record

Exact CI, Database, staging, observer and production run links; batch ID; source
SHA; safe failure code; first and most recent successful observation timestamps;
any policy changes. No credentials, candidate content or database dumps.

## Drift notes

GitHub environment policy is hosted configuration. The controller verifies it at
admission and dispatch. Legacy production-release workflows must not retain
production environment access while automation is enabled, because that branch
can contain an older workflow definition without the batch guard.

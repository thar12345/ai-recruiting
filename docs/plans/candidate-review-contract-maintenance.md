# Candidate review contract maintenance

Upgrade the hosted October 8 head/floor `20261008010000` to the reviewed
October 10 head/floor `20261010000000`. The production exception admits only
project `rnhlaavrhzcjalzhsomi` and equal head/floor pairs at the source,
intermediate `20261009000000`, or target. A later target retires this exception.
The earlier Sourcing bridge remains retired; do not use `sourcingContractBridge`.
No shipped migrations are changed by this release-tooling path.

1. Require green CI and Database on the exact release revision. Record current
   canonical deployments, Auth/provider settings and worker identities. Close
   positive gates and Google login, archive the app, retire old immutable handlers
   from dispatch, and retain evidence that all executing steps drained.
2. Use the existing [maintenance preparation and encrypted custody procedure](sourcing-contract-maintenance.md#prepare-and-retain-recovery-evidence),
   selecting `source_profile=review` in both prepare and backup workflows. Staging
   is pinned to `awlmdhtbmdygijyshhyp` on `main`; production is pinned to its
   named project on `production-release`. Production uses a reviewed request with
   `candidateReviewContractBridge=true` and `bootstrapFoundation=false`.
   Preparation verifies exact current/recorded deployment identities before
   routing workflows and then web to maintenance; it does not migrate or unarchive.
3. Capture a fresh full encrypted snapshot. Download into private custody and
   verify it at its exact captured Git SHA with
   `staging-maintenance-custody.ts --verify <directory> <project-ref>`.
   Retain successful independent network-isolated Auth-preserving restore,
   inventory/security/Storage verification and migration rehearsal to the target.
   A retained backup alone does not establish restore proof.
4. Staging uses the existing `slack_contract_bridge=true` release with the `review`
   source profile. Production retains the existing
   `SOURCING_MAINTENANCE_BACKUP_RUN_ID` and
   `SOURCING_MAINTENANCE_RESTORE_EVIDENCE` variable names and production maintenance
   workflow filenames. Set them to the new successful snapshot and private proof,
   then rerun the exact production request. The snapshot must be successful,
   unexpired, less than 24 hours old and bound to that same request SHA.
   `--verify-review-contract-bridge` is read-only; the release rechecks closed Auth,
   archived app, closed gates and exact maintenance identities before building
   and immediately before `--apply-review-contract-bridge`.
5. Verify the target schema and new compatible worker candidate, then verify the
   canonical worker identity and readiness after it routes to that worker.
   Unarchive only during this operator window, once the canonical route reaches
   the new compatible worker. A bridge-only read-only wait polls that exact app
   for up to 120 seconds after canonical readiness, before registry sync; unarchive
   in this window. Timeout or invalid app evidence fails closed in maintenance.
   The workflow can then verify the active registry
   and canary and finish web cutover. Keep Auth and positive gates closed until
   the bridge workflow completes successfully and both canonical apps are verified.
   Restore the recorded settings, deploy the same code ordinarily with the bridge
   flag absent or false, and verify readiness reflects those settings. This creates
   no Sending proof or authority.

On failure keep maintenance, closed Auth and archived workers. Retry only from an
admitted exact boundary. After the floor advances, never route an older runtime
onto the new schema; use retained verified recovery or reviewed forward repair.

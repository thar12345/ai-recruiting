# October 8 Sourcing contract maintenance

This procedure upgrades the existing October 7 schema and runtime contract
`20261007000000` to `20261008010000`. The new result projection and chat-thread
functions require the new runtime; the ordinary deployment path correctly
refuses to migrate underneath the old runtime. The exception is pinned to this
checked target and to production project `rnhlaavrhzcjalzhsomi`. It does not
permit an empty-database bootstrap or any other production contract transition.

The populated staging rehearsal found pending deferred aggregate-trigger events
after the thread migration backfilled existing strategies. The unreleased
October 8 migration now completes those checks before its next `ALTER TABLE`
and keeps constraint checks immediate for the remaining backfills in that
transaction. All constraints remain enforced. Verify this against retained
source data: a fresh-database migration does not exercise those pending events.

## Prepare and retain recovery evidence

1. Record both environments' current canonical Vercel deployment IDs, positive
   provider gates, Google Auth setting, Inngest app and serving handler identities.
   Close the positive provider gates, close Google login, archive the exact
   Inngest app and verify its existing work has drained. Archiving alone is not
   drain evidence; any already executing step must finish or stop before capture.
   Retire the old immutable handler from dispatch as well as its canonical alias.
2. Require green CI and Database checks on the exact current main SHA. In staging,
   dispatch `prepare-staging-maintenance.yml` with `source_profile=sourcing`.
   In production, merge a normal reviewed production-release request whose tree
   matches that main SHA, with `bootstrapFoundation=false` and
   `sourcingContractBridge=true`, then dispatch
   `prepare-production-sourcing-maintenance.yml` on `production-release`.
   Both preparation workflows require the exact current project/deployment IDs
   and a private worker-drain evidence reference. They verify both recorded
   maintenance deployments before routing workers and then web to maintenance.
   They do not modify the database or unarchive workers.
3. Generate a new private age identity with the checked custody command. Retain
   the identity in the ignored private custody directory; upload only its public
   recipient to the snapshot workflow. Capture with
   `backup-staging-maintenance.yml` or
   `backup-production-sourcing-maintenance.yml`, selecting `sourcing`.
   The encrypted snapshot preserves application data, Auth users and identities,
   roles, grants, security inventory, Auth configuration and Storage objects.
   Before/after inventories must match while maintenance remains in place.
4. Download the encrypted artifact into that custody directory, check out the
   exact snapshot Git SHA in a clean checkout and run the existing isolated
   `staging-maintenance-custody.ts --verify <directory> <project-ref>` command.
   It restores to a disposable network-isolated Docker database, verifies the
   retained source inventory and security, replays migrations and verifies the
   target inventory and contract. Retain its successful private evidence.
   A retained archive alone is not restore proof.

## Upgrade and reopen

Staging uses the existing checked `slack_contract_bridge=true` deployment path
from the prepared maintenance runtimes; the source snapshot profile remains
`sourcing`. That bridge already recognizes the exact October 7 source and both
October 8 migration boundaries.

For production, set `SOURCING_MAINTENANCE_BACKUP_RUN_ID` to the successful snapshot
run and `SOURCING_MAINTENANCE_RESTORE_EVIDENCE` to its private verified restore
reference. Rerun the exact production release. The release requires a successful,
unexpired encrypted artifact from the same release-branch SHA, captured within
24 hours, and checks live Auth closure, archived app, maintenance deployment
identities and all five closed positive provider gates before building and again immediately before migration. The
provisioner permits only equal head/floor pairs at October 7, the intermediate
October 8 migration, or the target. Ordinary production releases retain their
existing compatibility checks.

Verify new candidate health and the target schema before canonical cutover.
Only unarchive the app when its registry points to the new compatible worker;
never reopen an old handler. Verify the checked registry and canonical readiness.
Restore the recorded Auth and provider settings, then deploy the same code again
through the ordinary staging path and a production request with the maintenance
flag removed or false. Verify readiness reflects the restored Sending gate.
Removing maintenance does not create Sending capability proof or scoped authority.

On any failure retain closed Auth, archived workers and the verified maintenance
routes. Recheck canonical identities before retrying an uncertain routing write.
After a floor-raising migration, do not route the old runtime onto the new schema.
Use the retained Auth-preserving backup and isolated rehearsal evidence for a
reviewed recovery, or resume forward from the admitted exact migration boundary.

## Retirement

The candidate review foundation (PRO-329, migration `20261009000000`) moved the
checked head past `20261008010000`, so the production Sourcing bridge and its
maintenance preflight now refuse every transition, as the pin intends. A later
production contract transition needs its own reviewed bridge.

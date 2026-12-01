# Releases

## Deployment mechanics

Shared mechanics of `.github/workflows/deploy-staging.yml` and
`.github/workflows/deploy-production.yml`:

1. Gate. Both environments admit an exact green main SHA through the batch
   controller. Manual staging accepts `main` only when no batch is active.
   Both paths require successful exact-SHA `CI` and `Database` runs.
2. Preflight. Frozen install, exact Vercel project settings, validated release and
   runtime values, Inngest API preflight. Production web requires both its
   Vercel project hostname and the public domain. Probes use the project
   hostname. Web and worker runtimes use the public `APP_ORIGIN` for OAuth,
   browser origin checks and links to the app. Sign-in starts on the public
   domain so the callback receives the verifier cookie set during login.
3. Schema contract. Read the revision constants from
   `packages/database/src/schema-compatibility.ts`. Before merge, CI applies the
   batch controller's overlap rule to the pull request's base and head
   (`scripts/infrastructure/schema-floor-advisory.ts`) and warns, without
   failing, when the head would need a maintenance window.
4. Candidate builds before any database mutation, with source maps uploaded to
   Sentry.
5. Capture serving deployments and call each one's authenticated `/api/ready`.
   This is the schema floor gate. The serving runtime's window must overlap the
   target database window, unless a reviewed bridge applies.
6. Hosted provisioning once: `pnpm db:hosted:provision -- <env>`
   (`scripts/database/provision-hosted-database.ts`). It verifies project and
   region, release compatibility, SSL, runs a dry run then the push, verifies
   migration history and the sending operator boundary, provisions runtime logins
   and verifies each by connecting. It then rechecks that the unchanged serving
   deployments still pass readiness.
7. Workflows before web. Deploy the workflows candidate with an allowlisted
   `--env` set, check liveness, readiness and cloud registration, promote it, sync
   `/api/inngest` to the Inngest environment through `INNGEST_API_KEY`, verify the
   registry and run the triggerless `infrastructure-canary` to exact completion.
8. Web. Deploy, check liveness and readiness while the old web is canonical,
   promote, recheck.
9. Evidence goes to the job summary: prior and new deployment ids, schema and
   runtime windows.
10. Rollback restores the captured prior immutable deployment only when a project
    domain still points at this run's candidate, and resyncs the prior Inngest
    registry if a sync was attempted. Migrations are never reversed. Fixes go
    forward.

Blue and green logins: runtime logins are `provena_web_login_{blue|green}` and
`provena_worker_login_{blue|green}`. The slot comes from the login suffix in
`WEB_DATABASE_URL` and `WORKER_DATABASE_URL`, both must agree, and the owner, web
and worker passwords must differ (`packages/config/src/internal/release-env.ts`).
Switching slot rotates credentials.

Staging specifics: the shared `release-lane` lock serializes the controller,
observer and both deployment workflows. Mutually exclusive bridge inputs
(`bootstrap_foundation`, `empty_staging_contract_upgrade`,
`staging_contract_bridge`, `scoped_sending_contract_bridge`,
`slack_contract_bridge`, `linkedin_staging_bridge`) each allow one exact
reviewed head and floor transition.
Bridges route canonical domains to recorded database-independent bootstrap
deployments before migrating. Once migration starts, recovery is forward only.

The LinkedIn staging bridge admits only the reviewed staging project, its
recorded source window, and the committed intermediate schema boundaries. It
requires a fresh encrypted staging snapshot for the same commit and restore
evidence. It rechecks maintenance before provisioning, then waits for the
operator to unarchive the canonical staging worker before registry sync. The
production bridge has a separate admission contract.

The opt-in `resume_archived_workflows` staging input admits a separate operator
checkpoint. It requires manual main admission, paused release automation, closed
sending gates and an archived app registered to the canonical staging worker.
The retained web and worker must also report disabled sending and provider
execution before provisioning, so rollback cannot resume provider work.
It excludes release batches and schema bridges. After canonical worker readiness,
the workflow waits within a bounded window for the operator to unarchive the
same app before registry sync. The checkpoint reads app state without changing
it. Ordinary schema compatibility, registry, canary and rollback checks remain
required; the input grants no sending authority.

The manual production path is a push to `production-release` that changes
the release request file. The workflow reads that file from the branch, and it is
not present on `main`. Authorization requires that the
commit is the branch tip, the release SHA is the current `main` tip, and GitHub has
a successful `staging` deployment for that SHA. Approval comes from branch
protection on `production-release`. This maintenance path requires automation
to be paused and the environment policy to permit the branch. Automated admission
uses the batch ledger instead of requiring the source to remain the main tip.
A disposable local `local:setup` and `db:test`
run precedes hosted provisioning. Slack secrets reach web only when the Slack gate
is exactly `1`.

The production `linkedInProductionBridge` request selects one project-pinned
maintenance transition: the LinkedIn schema floor raise from head
`20261127080900` (floor `20261117030958`) to head `20261129093717` (floor
`20261127081500`). It shares the `linkedin` source profile and the committed
intermediate boundaries with the staging LinkedIn bridge. The retired
`outreachContractBridge` key is accepted only as `false`. Its read-only preflight requires closed provider gates,
archived workflow admission, canonical maintenance deployments, a fresh encrypted
snapshot and restore evidence. The provisioner admits only the reviewed source,
committed intermediate migration boundaries and exact target head/floor.
It refuses later targets and retired production bridge requests. Provisioning
rechecks maintenance immediately before applying once. The workflow requires
operator unarchive after canonical worker readiness and before registry sync.
Changing a bridge does not create sending authority or enable provider execution.
A schema head advance retires the pinned bridge before database or platform
access, even when the compatible runtime floor stays unchanged.

Historical production snapshot replay gives the checked LinkedIn suppression
index a bounded execution budget through
`scripts/database/outreach-maintenance-index.ts`.
The replay requires the exact migration fingerprint and retains the original lock
limit and every other statement budget. The complete migration and its original
ledger statements commit atomically. Hosted provisioning and read-only preflight
do not invoke this executor.

Chat sourcing on Exa uses the retained staging `slack_contract_bridge` and
production `outreach_contract_bridge` selectors. It raises the database floor
from `20261030202059` to `20261101021046` and moves the head from
`20261030235629` to `20261102070056`. Both selectors admit the same finite source
and intermediate migration boundaries, with separate project pins. They reject
every older source, including the retired Company Brain transition, and any
target outside the reviewed head and floor. An ordinary release refuses this
transition, because the target floor passes the serving runtimes' maximum, so
the batch ledger blocks it as `maintenance_required`.
Staging requires both canonical domains to already use the recorded maintenance
deployments before the bridge proceeds. The `chat_sourcing_exa` source profile pins
the source ledger and both serving runtime windows in
`scripts/backup/staging-maintenance-source-profile.ts`.
Historical source profiles remain available for snapshot validation.

LinkedIn maintenance also accepts an immutable `release-candidate/<source-sha>`
through explicit dispatch. Preparation, snapshot and deployment require the exact
current main commit with successful CI and Database runs. The shared source check
is `scripts/infrastructure/verify-production-maintenance-source.sh`.
The deployment input `linkedin_production_bridge` is mutually exclusive with a
release batch and retains staging proof and all maintenance checks. Snapshot proof
must match the dispatch branch and commit. This path uses the existing candidate
environment policy; it does not grant production access to main or enable automatic
maintenance transitions.

The explicit `restore_outreach_gates` operation performs an ordinary compatible
redeployment after the same candidate has a successful production release. It is
mutually exclusive with the bridge and batch paths and repeats the current-main,
CI, Database, staging and release-lane checks. The ordinary serving-runtime
compatibility gate applies; this operation cannot select a schema bridge.

Maintenance and operator workflows, all manual:

| Workflow                                                                         | Purpose                                                                                                                                                                                                                                                                                                                                  |
| -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `prepare-staging-maintenance.yml`, `prepare-production-sourcing-maintenance.yml` | Route workflows then web to database-independent bootstrap deployments and stop in maintenance.                                                                                                                                                                                                                                          |
| `backup-staging-maintenance.yml`, `backup-production-sourcing-maintenance.yml`   | Capture a quiesced source encrypted to an operator-supplied public recipient, kept as a short-lived artifact.                                                                                                                                                                                                                            |
| `bootstrap-production-member.yml`                                                | Create the first production Member with `pnpm members:bootstrap`.                                                                                                                                                                                                                                                                        |
| `chat-rollout-production.yml`                                                    | Count rows, enroll or withdraw pilot Members, or switch the chat for everyone, then count again and compare. The web no longer reads either switch.                                                                                                                                                                                      |
| `autonomous-sourcing-policy-production.yml`                                      | Show the autonomous sourcing settings, or change some with a reason, an expected version and an actor Member, through `pnpm autonomous-sourcing:policy`. Every input reaches the shell as an environment variable.                                                                                                                       |
| `autonomous-judge-replay-production.yml`                                         | Estimate, request or read a judge prompt replay through `pnpm --silent ai:judge-replay`, from `production-release` after the typed project ref. Inputs cross the environment and a request file. The command reads no provider key; the worker holds it. See [autonomous-sourcing-judge-replay.md](autonomous-sourcing-judge-replay.md). |
| `scoped-sending-health.yml`                                                      | One bounded provider health read with fenced persistence.                                                                                                                                                                                                                                                                                |
| `market-headcount-backfill.yml`                                                  | Inspect, or confirm one bulk headcount backfill request, through `scripts/operators/market-headcount-backfill.ts`. Database only, no provider key.                                                                                                                                                                                       |
| `instantly-staging-maintenance.yml`                                              | Inspect, provision or archive pinned staging Instantly history while retaining the serving runtimes.                                                                                                                                                                                                                                     |

## Batched release flow

The controller is `.github/workflows/release-batches.yml`.
It runs after workflow completion, on a bounded schedule and on manual dispatch.
After admission, child workflows dispatch a controller tick before hosted effects.
The shared lock queues that tick until the child concludes, including on failure.
A failed dispatch prevents hosted effects rather than relabeling a completed cutover.
The schedule is a recovery fallback rather than the observation clock.
It checks out trusted main and consumes no artifacts from the triggering run.

1. Admission selects the newest green main commit after the successful production
   baseline. Each candidate needs successful push CI and Database runs for its
   exact SHA. Pending and failed results never count as green.
2. A candidate branch pins both source and deployment workflow definitions.
   Its name includes the full source SHA. Every child claim rechecks the branch,
   main ancestry, exact CI, production baseline and environment policies.
3. A GitHub deployment in the `release-batch` environment stores the candidate
   SHA, previous production SHA and protocol version. Its task separates release
   state from GitHub's environment deployment records.
4. Append-only deployment statuses record intent before dispatch, child run and
   attempt identities, successful observations, promotion and terminal state.
   The state machine is `scripts/infrastructure/release-batches.ts`.
5. Staging deploys through its full migration, readiness, registry and canary
   gates. New merges accumulate for the next batch while staging stays fixed.
6. The observer checks canonical Vercel identity, liveness, authenticated
   readiness, schema windows, sending gates, the active Inngest registry and the
   triggerless infrastructure canary. It is
   `.github/workflows/observe-release-batch.yml`.
7. One bounded runner holds the release lane throughout the two-hour health
   window. It probes staging at ten-minute intervals and persists each passing
   sample in the ledger. The loop is
   `scripts/infrastructure/observe-release-window.ts`.
   A long sample gap restarts the window. A failed probe stops the observer.
   Promotion requires a recent sample and a successful observer conclusion.
8. Production receives the exact staged source SHA. Main can advance without
   changing the candidate. The production child rejects expired samples.
9. Successful production closes the batch and explicitly wakes admission.
   The next admission coalesces waiting
   merges into the newest green main commit.

## Gates and authority

`RELEASE_BATCHES_ENABLED` is a nonsecret GitHub repository variable. Only exact
`1` enables transitions. Blank or absent pauses them. Pause does not interrupt an
already executing deployment.

The shared concurrency queue never cancels a running release. The observer holds a runner for the bounded observation window. Manual deploys cannot replace a healthy held batch. A paused blocked batch
permits explicit manual repair under the same lock.
Automated production permits only candidate branches in its environment policy;
staging also permits guarded manual main deployments. The controller verifies
these policies rather than assuming they are configured.

The controller has repository contents, actions, deployments and issue write
permissions. It has no provider, database or runtime secrets. Environment-scoped
credentials reach guarded deployment, observation and manual maintenance jobs. The observer
never receives outbound provider credentials.

Staging Instantly maintenance has separate read-only inspection, schema
provisioning and historical archival operations in
`.github/workflows/instantly-staging-maintenance.yml`.
Admission requires an exact green main commit and an unheld or paused blocked
release lane under the shared concurrency lock. Release pause is checked through
the absence of `RELEASE_BATCHES_ENABLED` in the workflow variables snapshot.
Live repository-variable readback remains an operator responsibility.
The maintenance controller uses the admitted main source. Migration inventory and
the unchanged hosted provisioner use a separate, fixed immutable checkout with
its own frozen dependencies. Both sources require successful exact-commit CI and
Database checks. The script verifies the secondary checkout's root, commit and
clean state, then reads its checked inventory and schema contract. Provisioning
repeats these checks before applying only the pinned additive transition;
later migrations on main are outside its authority.
Platform checks pin the staging project, serving deployment IDs, runtime source
and schema transition, with sending gates closed.
Writes additionally require an archived Inngest app and fresh operator attestations
that workers are drained and the provider campaign is paused.
`scripts/infrastructure/instantly-staging-maintenance.ts` rechecks live platform
identity, source schema and attestation freshness before calling the existing
provisioner or transactional archival operator. It does not repeat release admission
or read the repository variable.
Archival separately requires confirmation of company suppression for the prior
test recipient. The pinned, unrevoked connection may be connected or disconnected
with `provider_not_configured`; its identity and workspace guards remain required,
and the audit preserves the actual prior status and error code.
The workflow retains deployments, provider credentials and
Inngest registration, and receives no outbound provider credential.

Target schema windows must overlap the recorded staging and production runtime
windows. A raised floor outside either serving window blocks for maintenance.
Automated requests cannot select bootstrap or contract bridge options. The full
serving-runtime checks still run before hosted provisioning.

## Failures and recovery

A failed child or health observation blocks the lane and opens a GitHub issue.
Candidate movement or changed exact CI also blocks dispatch. An unclaimed
workflow dispatch times out without retrying its uncertain external effect.
Duplicate claims and reruns fail closed.

An explicit stop requires the repository gate to be paused and marks the exact
held batch blocked for maintenance. Queued children then fail admission.
Acknowledgment requires the repository gate to be paused, the exact blocked batch
ID and no pending child workflow. It closes the failed record and permits a fresh
admission after repair. It never retries a dispatch or rolls back migrations.
Operator procedures are in
`.agents/skills/operating-runbooks/references/batched-releases.md`.

## Known gaps

- GitHub schedules can be delayed. Sample freshness and gap checks extend the
  release delay rather than treating unobserved time as healthy.
- Observation checks service readiness and the infrastructure canary. It does not
  classify Sentry issues, evaluate provider delivery outcomes or send test outreach.

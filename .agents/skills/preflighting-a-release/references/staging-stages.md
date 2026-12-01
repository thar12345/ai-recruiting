# Staging release stages

Source: `.github/workflows/deploy-staging.yml`, one job named `release` in environment `staging`, 45 minute timeout. Step names below are exact and are what `scripts/infrastructure/staging-deployment-workflow.test.ts` pins. Re-read the YAML before relying on any literal here. Pinned heads, floors and commits change with every bridge.

## Contents

- [Trigger, lock and inputs](#trigger-lock-and-inputs)
- [Which input gates which step](#which-input-gates-which-step)
- [Stages in order](#stages-in-order)
- [Failure steps](#failure-steps)
- [What the infrastructure test pins](#what-the-infrastructure-test-pins)
- [Where the docs and the YAML disagree](#where-the-docs-and-the-yaml-disagree)

## Trigger, lock and inputs

- Trigger: `workflow_dispatch` only. There is no `sha` input. The run SHA is the tip of `main` when it starts.
- Lock: concurrency group `release-staging`, `cancel-in-progress: false`. `prepare-staging-maintenance.yml`, `backup-staging-maintenance.yml` and `scoped-sending-health.yml` use the same group, so they queue behind a release and a release queues behind them.
- Permissions: `actions: read`, `contents: read`.
- Inputs, all required booleans that default to `false`:
  - `bootstrap_foundation`: allow the recorded database-independent bootstrap deployment to be the serving one. The first credentialed bootstrap is consumed. Every future dispatch sets it false.
  - `empty_staging_contract_upgrade`: staging-only exception for an exact reviewed transition when no business rows exist.
  - `staging_contract_bridge`: the historical non-empty bridge.
  - `scoped_sending_contract_bridge`: the scoped Sending maintenance bridge.
  - `slack_contract_bridge`: the Slack maintenance bridge.
- Exactly one of the four mode inputs may be true, with `bootstrap_foundation` false. The step "Prepare reviewed staging contract bridge" asserts `bootstrap_foundation` and the empty upgrade are false and the other bridges are false. The provisioner also exits non-zero when more than one mode flag is present.

## Which input gates which step

| Step                                                      | Runs when                                                                                            |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Prepare reviewed staging contract bridge                  | any of the three bridge inputs                                                                       |
| Select staging serving deployments                        | always. Uses bridge deployment ids when a bridge input is true, otherwise the captured canonical ids |
| Verify empty staging contract upgrade                     | `empty_staging_contract_upgrade`                                                                     |
| Preflight serving web / workflow deployment compatibility | not the empty upgrade                                                                                |
| Recheck serving web / workflow deployment after migration | not the empty upgrade                                                                                |
| Provision hosted database                                 | always. The command depends on the input (see stage 15)                                              |
| Record empty staging upgrade recovery                     | failure, empty upgrade, and the database step did not skip                                           |
| Record staging contract bridge recovery                   | failure, and any bridge input                                                                        |
| Restore canonical deployments after failure               | failure, not the empty upgrade, and both serving ids were selected                                   |

Every other step runs on every release.

## Stages in order

Each entry: gate, what it runs, what it records, what the test pins.

1. **Check out repository, Verify main checkout before preparation.** Always. Checks out without persisted credentials, then requires `GITHUB_REF` to be `refs/heads/main` and HEAD to equal `GITHUB_SHA`. Pinned: "keeps one protected manual staging release boundary".
2. **Set up Node.js, Enable repository-pinned pnpm, Restore pnpm store, Install dependencies.** Always. Node from `.node-version`, pnpm must report the repository pin, frozen install.
3. **Preflight staging release configuration.** Always. Asserts the Sentry and OTLP names are non-empty, that the public Supabase URL equals the project-ref URL, then runs `loadHostedDatabaseProvisioningConfig("staging")`, `parseWebServerEnv` and `parseWorkflowsEnv`. The first requires the six provisioning names in `packages/config/src/release.ts` and equal blue or green slots. Pinned: "preflights hosted credentials and restores exact deployments on failure".
4. **Preflight staging Inngest API.** Always. `INNGEST_ENVIRONMENT` must be `staging`, the API key non-empty, and `GET /v2/apps/provena-workflows` must return 200 or 404.
5. **Pull staging web project settings, Verify staging project boundary.** Always. The Vercel project must match the recorded settings (framework, root directory, build and install commands, Node 24, region `iad1`, previews disabled, no Git link, SSO protection), own exactly one verified domain, and hold no persistent environment values. Pinned: same boundary test (counts of domain and env assertions).
6. **Read checked schema contract.** Always. Reads the five constants from `packages/database/src/schema-compatibility.ts` and exports `head`, `minimum_runtime`, `runtime_maximum`, `web_runtime_minimum` and `worker_runtime_minimum`. All must be 14 digits and ordered. `TARGET_SCHEMA_HEAD` below is `head`.
7. **Build staging web candidate, Retain staging web candidate.** Always. `vercel build --prod` with public values and Sentry upload variables, then keeps the output aside so the workflow build does not overwrite it. Pinned: "builds workflow source maps without exposing release credentials".
8. **Pull and Verify staging workflow project, Build staging workflow candidate.** Always. Same boundary checks for the workflows project, then its own prod build.
9. **Verify exact main CI and Database results.** Always, before any hosted change. Calls `actions/runs?head_sha=<run sha>` and requires the latest `push` run (else the latest `workflow_dispatch` run) of both `CI` and `Database` on `main` to be completed with success. Polls up to 120 times at 10 seconds. Exits at once on a completed non-success. Pinned: "requires exact main CI and Database runs, preferring push over manual recovery" and "staging preparation waits for pending exact-main results and stops on terminal failure or API error".
10. **Capture canonical staging web deployment, Capture canonical staging workflow deployment.** Always. `vercel inspect` of each canonical origin: id starts with `dpl_`, `READY`, target `production`, expected project name. Outputs the prior ids and URLs used for rollback.
11. **Prepare reviewed staging contract bridge.** Bridge inputs only. See [Bridge step](#bridge-step).
12. **Select staging serving deployments.** Chooses the bridge ids or the captured ids as the serving pair.
13. **Verify empty staging contract upgrade.** Empty upgrade only. Requires closed Auth (site URL, callback, Before User Created hook, every `external_*_enabled` false), then `pnpm db:hosted:provision -- staging --verify-empty-staging-upgrade`, which refuses any Auth user, Member, Company, Role, sending domain or mailbox, job, outbox event, webhook inbox row or AI run. Pinned: "requires closed Auth and an empty database before the staging contract exception".
14. **Preflight serving web deployment compatibility, Preflight serving workflow deployment compatibility.** Not the empty upgrade. Reads `/api/ready` of the serving deployment with the health token. Accepted web formats: `legacy` (`schemaRevision`, `status`), `window` (adds the three window revisions), `sending` (adds `sendingReleaseEnabled`), `slack` (adds `slackClientApprovalEnabled`). The workflow form is `window` with the contact, Instantly, Sending, Slack and `snd06` booleans. The window must satisfy `minimum <= target head` and `maximum >= target floor`. If readiness is not 200, only a bootstrap deployment is accepted, and only when `bootstrap_foundation` or a bridge input is true: its id must equal the recorded bootstrap id and `/api/health` must be `{"status":"ok"}`. For workflows the bootstrap must also return readiness 503 `initializing` and registry 503. Pinned: "checks web and workflow runtimes against their own schema floors".
15. **Provision hosted database.** Always. Re-inspects the canonical web deployment against the serving id, then runs exactly one command: `--apply-empty-staging-upgrade`, `--apply-slack-contract-bridge`, `--apply-scoped-sending-contract-bridge`, `--apply-staging-contract-bridge`, or plain `pnpm db:hosted:provision -- staging`. The provisioner (`scripts/database/provision-hosted-database.ts`) verifies the Supabase project, org and region, the checked migration inventory and release compatibility, enforces database TLS, runs `db push --dry-run` then `db push`, verifies migration state, creates or updates the selected `blue` or `green` web and worker logins, and connects as each runtime login. No other step touches the database. Pinned: "migrates once before cutting over workflows and then web", including the exact if-chain.
16. **Recheck serving web deployment after migration, Recheck serving workflow deployment after migration.** Not the empty upgrade. The same serving deployment must still be canonical and ready, and its readiness must now show the new `schemaRevision` and the new floor with its own unchanged window. This proves the predecessor survives the expanded schema.
17. **Deploy staging workflow candidate.** Always. `vercel deploy --prebuilt --prod --skip-domain` with an explicit `--env` allowlist. Credentials such as `DIRECT_URL`, `INNGEST_API_KEY`, `SENTRY_AUTH_TOKEN`, the Vercel token and the web database URL are excluded. Pinned: "injects only the workflow runtime's generic infrastructure values" (an exact sorted name list).
18. **Check staging workflow candidate.** Always. Liveness, authenticated readiness with the exact key set and boolean gates equal to the GitHub variables, and a signed `/api/inngest` probe: `authentication_succeeded`, `function_count` 59, event and signing keys present, `mode` cloud. Pinned: "checks the workflow-only readiness gates across a compatible cutover" and "authenticates cloud Inngest registry probes".
19. **Record staging workflow candidate identity.** Always. Candidate is `READY` at the immutable URL, and the canonical domain still points at the serving id.
20. **Cut over staging workflow project domain, Check canonical staging workflow.** Always. `vercel promote`, then polls up to 12 times until the canonical origin resolves to the same id and immutable URL, then liveness, readiness and the signed registry probe again.
21. **Sync and verify staging workflow registry.** Always. `POST /v2/apps/provena-workflows/syncs` to the canonical `/api/inngest` URL in the `staging` environment. Then polls the app (function count, not archived, latest sync app version equals the run SHA and URL matches) and the function list (exact id list, `slug == id`, none archived or paused, per-function trigger counts, read by following the page cursor). Pinned: "syncs the exact neutral registry and runs its hosted canary".
22. **Run hosted infrastructure canary.** Always. Invokes `infrastructure-canary` with idempotency key `staging-<run id>-<attempt>`, polls up to 30 times, and requires `COMPLETED` with output `{"status":"ok"}`. `FAILED` or `CANCELLED` fails the run.
23. **Restore staging web candidate, Deploy staging web candidate.** Always. Moves the kept web build output back, deploys it with `--prebuilt --prod --skip-domain` and the web allowlist. Pinned: "builds and deploys the complete generic web runtime projection" and "verifies staged production candidates before either canonical cutover".
24. **Check staging web candidate liveness, Check staging web candidate readiness, Record staging web candidate identity.** Always, with the previous web still canonical.
25. **Cut over staging web project domain, Check canonical staging web liveness, Check canonical staging web readiness.** Always. Promote, wait for the canonical id and URL to equal the candidate, then `{"status":"ok"}` and readiness with the exact key set and the head, floor and gate values. Pinned: "verifies the resolved web sending gate before and after cutover".
26. **Record deployment evidence.** Success only. Writes the "Staging release" job summary: run SHA, mode inputs, database window, previous and candidate and canonical ids for both projects, both origins, and the runtime ranges. This summary and the `staging` GitHub deployment record are the evidence the production workflow and operators read.

## Bridge step

"Prepare reviewed staging contract bridge" runs only for a bridge input. It asserts `GITHUB_REF` is `main`, `bootstrap_foundation` and the empty upgrade are false, and the other bridge inputs are false. Then:

- It compares `TARGET_SCHEMA_HEAD` and the minimum runtime to literals pinned for that bridge. A different checked head fails the step. This is how a bridge stops applying once the head moves on.
- The scoped and Slack bridges require the Inngest environment to be `staging`, the app to be archived, and the provider and Sending gates (and for Slack the client approval gate) to be off.
- It reads the Supabase Auth configuration and requires the staging site URL and callback, the Before User Created hook, and every external provider disabled.
- It runs the matching `--verify-*-bridge` provisioner mode.
- It checks that the serving deployments are either the recorded bootstrap ids or deployments built from the pinned source commits with pinned readiness values.
- It checks that the recorded database-independent bridge deployments expose only liveness (readiness 503 `initializing`, registry 503).
- It promotes the workflow bridge, then the web bridge, and waits until both canonical origins resolve to the bridge ids. Only then does the provision step run.

Tests: "bridges the exact non-empty staging contract with database-independent deployments", "Slack bridge is staging-only, gate-off, pinned, and uses the bootstrap recovery path", "scoped staging maintenance preserves source checks and requires retired Inngest admission".

## Failure steps

See `references/rollback.md` for behavior. Step names: "Record empty staging upgrade recovery", "Record staging contract bridge recovery", "Restore canonical deployments after failure". The last one is pinned by "preflights hosted credentials and restores exact deployments on failure".

## What the infrastructure test pins

`scripts/infrastructure/staging-deployment-workflow.test.ts` reads the YAML as text. It asserts:

- the manual, protected, non-cancelling boundary and the two project names;
- the exact order of 19 named steps, one plain provisioning call, and the provisioning if-chain;
- the CI and Database gate logic, by running the extracted `jq` against synthetic run lists;
- each runtime's schema floor, sending and Slack gates, and accepted readiness formats;
- the exact `--env` names forwarded to workflows and web, and that release-only credentials never appear;
- the registry sync, the function-count literals, and the canary;
- Instantly and Slack secrets withheld unless their flag is exactly `1`;
- the recovery logic and the two recorded bootstrap exceptions.

Because the tests are text assertions, changing the YAML without changing the test fails `pnpm check`. That is the sense in which the YAML is a contract.

## Where the docs and the YAML disagree

- `infrastructure/vercel/README.md` describes a staging Strategy-prompt activation step and a script for it. Neither is in the workflow or in `scripts/infrastructure/`.
- It also links `docs/plans/scoped-sending-staging.md`, which is not in the tree.
- Its bridge text covers the older bridges. The YAML also has `slack_contract_bridge`. Trust the YAML, the test and the provisioner.

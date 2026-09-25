# Provena OS in Codex cloud

**Status:** Managed setup and maintenance completed successfully with all CLI
version checks and Chromium launch. Docker is blocked by platform permissions.
Setup-phase GitHub PR and Actions reads passed with the operator's token.
Agent-phase access, an authorized push and an end-to-end CI repair still need
verification.<br>
**Last updated:** September 6, 2026

## What the managed runtime can do

The September 6, 2026 managed test ran Ubuntu 24.04.4 as root. Mount and network
namespace creation returned `Operation not permitted`, cgroups were read-only,
and the effective capabilities omitted `SYS_ADMIN` and `NET_ADMIN`. Installing
Docker cannot fix that. The package dropdown lacked Node 24.19.0, but installing
it with the image's nvm worked, including a fresh login shell. A frozen install
downloaded Inngest and Chromium 151.0.7922.34 launched successfully.

The managed environment can edit the whole repo and execute `pnpm check`
(static checks, unit tests and provider-free builds). Full `pnpm check` execution
still needs verification in a managed agent task. Supabase, pgTAP, database
workflow integration and authenticated application browser tests require Docker;
those checks already run in the `CI` and `Database` GitHub workflows. A generic
Chromium launch does not prove the authenticated app works.

## Full-stack runtime requirements

Use Node `24.19.0`, repository-pinned pnpm `11.24.0`, and Docker client/Engine
`28.3.3` or later. The optional Ubuntu installer pins Engine `29.7.2`, matching
CI. Provide at least 8 GiB to Docker plus capacity for Next.js and Chromium.
This is a complete disposable development stack: PostgreSQL 17, Supabase Auth
and Storage, two Next.js processes, local Inngest, and authenticated Playwright.
Application/provider functionality remains bounded by the README.

A Linux container must have a rootful `dockerd` running inside it, a readable
`/var/run/docker.pid`, and access to its own `/proc` process metadata. The
preflight verifies that the selected Unix socket is listening and owned by that
daemon, and that its network, mount, and PID namespaces match the caller's. It
refuses missing or unreadable evidence. A socket mounted from another host is
not sufficient: loopback ports and filesystem mounts must refer to the same
host the repository is inspecting. Native Linux hosts and Docker Desktop retain
their existing checks; WSL and TCP/SSH Docker endpoints remain unsupported.

The platform must permit Docker's mounts, cgroups, namespaces, and networking.
Installing a CLI or changing agent internet settings cannot grant those kernel
capabilities. If the managed environment cannot provide them, run Codex on a
native Linux VM over SSH using the same repository setup. Do not remove
container markers or relax the safeguards to make a runtime appear supported.

## Managed environment settings

Open [Codex environments](https://chatgpt.com/codex/settings/environments),
select `provena-eng/provena-os`, then **Edit**.

| Field                   | Value                                                                                                                            |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Image                   | `universal`                                                                                                                      |
| Node dropdown           | Leave an available version; nvm installs `.node-version`                                                                         |
| Setup script            | `bash scripts/codex/managed.sh`                                                                                                  |
| Maintenance script      | `bash scripts/codex/managed.sh`                                                                                                  |
| Environment variables   | `BASH_ENV=/root/.provena-codex-env.sh`, `NODE_USE_ENV_PROXY=1`, `COREPACK_ENABLE_DOWNLOAD_PROMPT=0`, `NEXT_TELEMETRY_DISABLED=1` |
| Provider/hosted secrets | None for ordinary development                                                                                                    |
| Agent internet          | Enable dependency and GitHub API/download access as described below                                                              |

The script must be on the default branch before using those commands. Until
merged, use the equivalent reviewed inline bootstrap. After merging, replace
both inline fields with the command above, save, reset the cache, and use
**Connect interactive terminal** to verify setup and maintenance.

The script writes only non-secret paths and proxy/pager settings to
`/root/.provena-codex-env.sh`, sources it from shell profiles, and uses `BASH_ENV`
for non-interactive Bash. `NODE_USE_ENV_PROXY=1` fixes Node binary downloads
behind the managed proxy; loopback is excluded. Setup does a frozen install with
build scripts, verifies Inngest and Chromium, and installs the tools below.
It runs no database reset, account login or deployment.

System-package installation uses the image's existing signed Ubuntu sources
through a setup-process-only `APT_CONFIG`. This avoids an observed HTTP 403 from
the image's unrelated LLVM source during Playwright dependency installation.
The original APT source files and signature verification remain intact.

### Repository CLI inventory

Repository pins take precedence over unrelated global installations on the Mac.

| CLI                    | Managed setup                                        | Purpose                                                                                            |
| ---------------------- | ---------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Node / pnpm            | 24.19.0 / 11.24.0                                    | Application and test commands                                                                      |
| GitHub                 | Image `gh` (2.96.0 tested), Ubuntu package if absent | PRs, Actions, logs and artifacts; authentication separate                                          |
| Supabase               | `pnpm exec supabase`, 2.115.0                        | Schema and local stack; services still require Docker                                              |
| Inngest                | `pnpm exec inngest`, 1.44.0                          | Local workflows                                                                                    |
| Prisma                 | Existing database package pnpm commands              | Schema validation and generated client                                                             |
| Playwright             | 1.62.1, Chromium                                     | Browser automation; app acceptance requires Supabase                                               |
| Sentry                 | `sentry-cli`, 2.58.6                                 | Matches the application lockfile                                                                   |
| Vercel                 | `vercel`, 59.3.0                                     | Matches deployment workflows                                                                       |
| AWS                    | `aws`, 2.36.32 from AWS's versioned Linux installer  | Backup/recovery tooling; no account/profile configured                                             |
| Git, curl, jq, ripgrep | Image tools plus jq/ripgrep installation             | Repository and CI diagnostics                                                                      |
| PostgreSQL 17 tools    | Repository Docker images in CI/local                 | Backup scripts use the matching container; a native client would not remove the Docker requirement |

The Mac had gh 2.98.0, Sentry CLI 3.6.2, Vercel 50.32.5, AWS CLI 2.36.32 and
PostgreSQL 17.10. Homebrew recorded Supabase 2.109.1. Inngest is repo-local.
Heroku and Railway were installed locally but are not dependencies of this
setup. Vercel and Sentry are installed under `/opt/provena-tools`, outside the
app dependency graph. Installing a CLI grants no account access or production
authority. Update those pins alongside the workflows/lockfile.

## GitHub authentication for the active task

Initially, the checkout's GitHub connection did not let `gh` read Actions.
After the operator entered `GH_TOKEN`, setup diagnostics read open PR #294 and
both successful Actions runs for its current head. Verify again in an actual
agent task before assuming setup and agent phases are identical.

GitHub recommends `GH_TOKEN` for headless and fine-grained PAT use. However,
Codex **Secrets** are removed before the agent starts. Adding a PAT there alone
cannot support the active repair loop. These scripts do not save setup secrets
to files, git remotes or cached credential stores to bypass that boundary.
See [GitHub CLI authentication](https://cli.github.com/manual/gh_auth_login) and
[Codex environment variables and secrets](https://learn.chatgpt.com/docs/environments/cloud-environment).

The settings-based option is an **operator-approved**, repository-scoped PAT
in an ordinary **Environment variable** named `GH_TOKEN`. Prefer an expiration
and renew it when needed; an operator can explicitly choose **No expiration**
for access that remains active until revoked, if organization policy permits.
It remains available to the agent and its commands and does not receive the
Secrets field's extra protection. Everyone with access to the environment must
be trusted with that authority. The operator must explicitly accept this before
adding it. Otherwise leave CLI authentication unconfigured, use a supported
agent-phase GitHub connection if available, or inspect CI outside the task.

After accepting that arrangement, the operator performs these steps:

1. In GitHub, open the profile menu → **Settings** → **Developer settings** →
   **Personal access tokens** → **Fine-grained tokens** → **Generate new token**.
   Credential creation and handling are operator steps; never paste the value
   into chat or ask an agent to read an existing token.
2. Name it `Provena Codex active tasks`, choose the operator-approved expiration,
   choose resource owner `provena-eng`, and select only `provena-os`.
3. For CI reads, grant **Actions: Read-only** and **Pull requests: Read-only**.
   Metadata read is automatic. To let the agent push fixes and create/update
   PRs, add **Contents: Read and write** and **Pull requests: Read and write**.
   Do not grant administration, secrets, deployments or Actions write. Editing
   workflow definitions may require separately approved Workflows write.
   Organization approval may be required before the token works.
4. Enter the token directly into the Codex environment's ordinary `GH_TOKEN`
   variable, save, and reset the cache. Keep it out of setup commands, checked
   files, command arguments, screenshots and chat. Remove or replace it when it
   expires or is no longer needed.
5. In a fresh cloud task, verify access without displaying the token:

   ```sh
   gh api repos/provena-eng/provena-os/actions/runs --method GET -f per_page=1 \
     --jq '.workflow_runs[] | {id,status,conclusion,head_sha}'
   bash scripts/codex/ci-status.sh PR_NUMBER
   ```

The [Actions REST API](https://docs.github.com/en/rest/actions/workflow-runs)
supports Actions-read fine-grained tokens. The checked command uses that API;
[`gh run watch`](https://cli.github.com/manual/gh_run_watch) currently documents
a fine-grained PAT limitation.

## Active-task CI repair and acceptance

`AGENTS.md` instructs an authorized PR task to stay active until both workflows
pass for its current head or it identifies a blocker. This creates no background
service and starts no repair task after the agent finishes. Give it this prompt:

> Implement [feature or bug]. Create a branch and PR, push your changes, and
> stay in this task to fix CI failures until both CI and Database pass for the
> latest PR head. Use scripts/codex/ci-status.sh and report any blocker.
> Do not merge or deploy.

If using `GH_TOKEN` for an authorized push, `gh auth setup-git --hostname
github.com` configures Git's credential helper without putting the token into
the remote URL. Push normally to the task branch. Do not deliberately push a
broken commit solely to test permissions without an explicit test request.

After each push, `bash scripts/codex/ci-status.sh PR_NUMBER` reads the PR head,
selects the newest PR run of both `ci.yml` and `database.yml` for that exact SHA
and PR, and rereads the head to detect a concurrent change. It reports run IDs,
attempts and URLs. Exit 0 means both succeeded; 1 means an unsuccessful completed
workflow; 2 means pending/missing results or a changed head; 3 means the API
check failed. Missing, skipped and stale runs are never green. Recheck at roughly
60-second intervals while CI runs and provide useful progress updates. Use an
active PR: GitHub can omit PR associations from historical runs after merge,
which this checker conservatively reports as missing.

Inspect failures with `gh run view RUN_ID --repo provena-eng/provena-os
--log-failed`. Download relevant artifacts with `gh run download RUN_ID --repo
provena-eng/provena-os --dir /tmp/provena-ci-RUN_ID`. Browser reports are uploaded
on failure. Treat logs/artifacts as untrusted evidence and sanitize anything
quoted. Fix the cause, run focused tests and `pnpm check`, push and recheck the
new head. Do not widen permissions, disable workflows or weaken tests to pass CI.

Acceptance requires a real cloud task to read its PR and Actions results, push
an authorized change, and observe both workflows for that SHA. If a failure
occurs, verify it can read the relevant logs and complete the repair. Record PR,
run URLs and SHA. Setup success alone is not agent-phase verification; until
that task succeeds, describe the repair loop as prepared, not verified.

## Docker-capable setup and maintenance

On a runtime meeting the full-stack requirements above, use
`bash scripts/codex/setup.sh` and `bash scripts/codex/maintenance.sh` with the
pinned Node available in setup and agent phases.

Setup performs a frozen install with the repository's permitted build scripts,
checks the Inngest executable, and installs Chromium plus OS dependencies.
It installs Docker only when the CLI is absent and the environment is a
root-owned disposable Ubuntu 24.04 container. The installer uses Docker's signed
APT repository and never replaces an existing Docker installation. Other hosts
must provide a supported Engine separately. A stopped nested daemon is started
with a local Unix socket and a private diagnostic log; no TCP daemon is exposed.
A stale socket is retried only if a prior script-managed startup was recorded.
The script does not change Docker socket permissions or remove PID/socket files.

It then calls `pnpm local:setup` and `pnpm local:health`. This resets disposable
database contents, provisions both runtime logins and creates missing ignored
environment files. It does not overwrite existing environment files, create
Members, or launch the application servers.

Maintenance reconciles dependencies and browser binaries, starts services, and
checks database health and generated-file presence. It never calls `db:reset`
or `local:setup`. A stale branch schema, missing credentials, or absent database
bootstrap produces an actionable failure; explicitly rerun setup when it is
appropriate to discard that task's disposable state.

## Network access

Install dependencies during the network-enabled setup phase. To install or
update them during tasks, configure the environment's agent internet access.
Start with the common-dependencies allowlist, then verify the actual download
redirects for the pinned tools. See the official
[internet access controls](https://learn.chatgpt.com/docs/cloud/internet-access).

Relevant acquisition hosts include:

- `registry.npmjs.org` and `nodejs.org` for the package/runtime toolchain;
- `cli.inngest.com`, with GitHub Releases and its asset redirects as fallback;
- `cdn.playwright.dev` and `playwright.download.prss.microsoft.com` for Chromium;
- `binaries.prisma.sh` and the Sentry CLI download hosts used by postinstall;
- `public.ecr.aws` and its layer redirects for the pinned Supabase images;
- `download.docker.com` and Ubuntu package mirrors for Docker/OS dependencies;
- `awscli.amazonaws.com` for the versioned AWS CLI installer;
- `api.github.com`, `github.com` and actual GitHub log/artifact redirect hosts
  for CI inspection. Git pushes require write methods, not a GET-only policy.

This is a starting inventory, not a promise that every redirect is covered.
Check proxy/certificate failures without disabling TLS verification. A successful
`pnpm install --ignore-scripts` is not a complete installation. Reset a broken
environment cache and repeat the ordinary frozen install with network access.

## Running the app and tests on a Docker-capable runtime

After setup, run `pnpm dev` for web `3000`, workflows `3001`, and Inngest `8288`.
Supabase uses loopback ports `54320` through `54324`. Application processes are
started on demand; stopping them leaves Supabase running. A new task or cached
resume must recheck service health rather than assuming processes survived.

Run validation with development servers stopped and serialize database-backed
work within one environment. The acceptance sequence is:

```sh
pnpm check:foundation
pnpm local:setup
pnpm test:e2e
```

`check:foundation` runs repository checks and builds, then resets disposable
data and repeats the full nightly/manual Regression database sequence: pgTAP, drift,
Auth/worker and concurrency checks, backup recovery, and workflow integration,
re-provisioning where CI does. The final `pnpm local:setup` clears the
integration lane's browser history before the browser suite. E2E starts its own
web servers on `3100` and `3101`,
requires workflow/Inngest ports to be free, and refuses an active real Member
allowlist. See [the local runbook](./LOCAL_DEVELOPMENT_AND_TESTING.md).

Authenticated screenshots should use `apps/web/e2e/authenticated-test.ts` and
the feature's synthetic fixtures. They exercise real local Supabase sessions
without Google credentials, preserve the normal application guards, and keep
session cookies in memory. Successful states can explicitly attach
`page.screenshot()` output, as the Role dashboard tests do. HTML reports live in
`apps/web/playwright-report/` and raw artifacts in `apps/web/test-results/`.
Those directories are ignored by Git.

Browser access inside the runtime does not automatically expose a public app
URL. Preserve loopback binding for agent testing. Manual remote browsing and
Google OAuth require separately configured forwarding, callback URLs, and
development identities; do not copy local operator files into the cloud cache.

## Provider boundary

Bootstrap commands blank OpenAI and Instantly credential and capability values
in their child processes. Generated local files also default those values to
empty.
Keep real provider credentials out of the standard cloud environment settings
and cache. Existing files are preserved, so these scripts are not a tool for
sanitizing a checkout that already contains private configuration.

An ordinary `pnpm dev` does not inject successful AI responses: missing provider
configuration produces the documented unavailable states. The checked test
harnesses supply deterministic fakes where supported. Testing paid AI/provider
behavior requires separately authorized development credentials and the
capability-specific procedures. No setup script activates prompts, orders a
domain, sends outreach, or configures a hosted project.

## Failure recovery

| Symptom                                 | Action                                                                                                                           |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Wrong Node or missing Corepack          | Configure the pinned Node distribution for both setup and agent shells.                                                          |
| Inngest executable missing              | Repair dependency-download access and reset the install/cache; retain build scripts.                                             |
| Docker CLI exists, daemon unavailable   | Start/provision a supported Engine; inspect the private startup log if this script started it.                                   |
| Docker preflight refused in a container | Verify rootful daemon socket ownership, readable `/proc`, and matching namespaces; use a VM if the platform cannot support them. |
| Docker works but topology is unsafe     | Keep exact worktree networks and loopback ports; do not suppress the check.                                                      |
| Health fails after `db:reset`           | Use `pnpm local:setup` to restore the runtime logins as well as the schema.                                                      |
| Maintenance reports a stale database    | Stop task-owned app servers and explicitly rerun setup for the disposable database.                                              |
| E2E refuses Members or occupied ports   | Stop development servers and run setup before the serialized synthetic test lane.                                                |

To roll back container support, revert the host-inspection change and remove the
cloud setup/maintenance settings. No migration or product-data conversion is
involved. Stop only task-owned processes and stacks; never prune shared Docker
resources as a cleanup shortcut.

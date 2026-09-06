# Provena OS in Codex cloud

**Status:** Checked development bootstrap and container preflight; managed Codex
platform execution has not been verified.<br>
**Last updated:** September 6, 2026

## Supported runtime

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

## Environment settings

In [Codex environment settings](https://chatgpt.com/codex/settings/environments),
select this repository and configure:

| Field                   | Value                                                                                                           |
| ----------------------- | --------------------------------------------------------------------------------------------------------------- |
| Node version            | `24.19.0`, including the agent phase                                                                            |
| Setup script            | `bash scripts/codex/setup.sh`                                                                                   |
| Maintenance script      | `bash scripts/codex/maintenance.sh`                                                                             |
| Environment variables   | `COREPACK_ENABLE_DOWNLOAD_PROMPT=0`, `NEXT_TELEMETRY_DISABLED=1`; optionally `CI=1` for CI-style test reporting |
| Provider/hosted secrets | None for normal development and tests                                                                           |

The scripts must exist on the environment's default branch before relying on
cached setup. Setup and maintenance are separate Bash invocations; their
exports do not configure later agent shells. Node must remain pinned there too.
Codex documents caching and setup-only secret availability in its
[environment guide](https://learn.chatgpt.com/docs/environments/cloud-environment).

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
- `download.docker.com` and Ubuntu package mirrors for Docker/OS dependencies.

This is a starting inventory, not a promise that every redirect is covered.
Check proxy/certificate failures without disabling TLS verification. A successful
`pnpm install --ignore-scripts` is not a complete installation. Reset a broken
environment cache and repeat the ordinary frozen install with network access.

## Running the app and tests

After setup, run `pnpm dev` for web `3000`, workflows `3001`, and Inngest `8288`.
Supabase uses loopback ports `54320` through `54324`. Application processes are
started on demand; stopping them leaves Supabase running. A new task or cached
resume must recheck service health rather than assuming processes survived.

Run validation with development servers stopped and serialize database-backed
work within one environment. The acceptance sequence is:

```sh
pnpm check:foundation
pnpm backup:recovery:smoke
pnpm test:e2e
```

`check:foundation` resets disposable data and includes repository checks, builds,
pgTAP, drift, Auth/worker checks, and workflow integration. Backup recovery runs
before browser fixtures. E2E starts its own web servers on `3100` and `3101`,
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

Bootstrap commands blank OpenAI, Instantly, and A4 capability values in their
child processes. Generated local files also default those values to empty.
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

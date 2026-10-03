# Provena OS in Claude Code on the web

**Status:** Environment created and probed October 2–3, 2026. Node 24.19.0,
the frozen install, `pnpm check` and the provider-free canary preview pass in a
cloud session. Docker Engine starts and runs containers in the sandbox when
started as the host daemon; the per-session start below is checked but its
first cloud run, and `pnpm local:setup` / `pnpm check:database:core` /
`pnpm test:e2e` on that daemon, are still unverified.<br>
**Last updated:** October 3, 2026

This page is the Claude counterpart of [Codex cloud setup](./CODEX_CLOUD_ENVIRONMENT.md).
The repository rules, provider boundary and validation contract are the same;
only the runtime differs. Claude cloud sessions read `CLAUDE.md`, `AGENTS.md`
and `.claude/settings.json` from the clone, so the repository instructions apply
unchanged.

## What the sandbox is

The October 2026 probe ran Ubuntu 24.04 x86_64 as root in a VM-style sandbox:
no `/.dockerenv` or `/run/.containerenv` marker, PID 1 cgroups at `/`, and
`service docker start` refused by its own `ulimit` call. Starting `dockerd`
directly succeeded: `DOCKER_OK server 29.6.2 storage overlayfs`, and
`docker run --rm hello-world` printed its greeting. The repository's Docker
preflight treats a markerless Linux host as native, so a daemon started this
way is accepted without touching the container checks.

The image ships Node 20–22 with 22 first on `PATH`, pnpm, Docker, `gh`, `git`,
`jq` and `ripgrep`. It does not ship Node 24.19.0 or Playwright's Chromium;
the setup script installs both. Daemons do not survive the environment's
filesystem snapshot, so Docker Engine is started by a `SessionStart` hook at
the beginning of every session, not by setup.

## Environment settings

Open [claude.ai/code](https://claude.ai/code), the cloud icon above the
message box, then **Add cloud environment** (or **Edit**).

| Field                 | Value                                                                                                                     |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Name                  | `provena-os`                                                                                                              |
| Network access        | **Custom** with "Also include default list of common package managers" ticked                                             |
| Custom domains        | `cdn.playwright.dev`, `playwright.download.prss.microsoft.com`, `cli.inngest.com`, `binaries.prisma.sh`, `public.ecr.aws` |
| Environment variables | see below                                                                                                                 |
| Setup script          | the contents of [`scripts/claude-cloud/setup.sh`](../scripts/claude-cloud/setup.sh)                                       |

Environment variables (visible to everyone who can use the environment, so no
secrets):

```
NODE_USE_ENV_PROXY=1
COREPACK_ENABLE_DOWNLOAD_PROMPT=0
NEXT_TELEMETRY_DISABLED=1
CI=1
PREPULL_SUPABASE_IMAGES=0
OPENAI_API_KEY=
CRUSTDATA_API_KEY=
INSTANTLY_API_KEY=
```

The blank provider keys are deliberate. Every paid provider path in this
repository is selected by the presence of its key, so blank keys make the chat
agent fail closed as `configuration_unavailable`, select the unavailable Crust
ports and make provisioning answer `provider_not_configured`. That is the
correct state for an agent writing code and running `pnpm check`.

After changing the setup script or its variables, use the environment's
reset-cache option so the snapshot is rebuilt rather than reused.

## Setup script

`scripts/claude-cloud/setup.sh` is the source of truth; paste its contents
into the **Setup script** field, because the repository may not be cloned when
the field runs. It:

- installs Node 24.19.0 from `nodejs.org` and replaces the image's Node where
  `PATH` already finds it, so no `PATH` edit is needed in later shells;
- enables Corepack's pinned pnpm and installs `jq`, `ripgrep`, `curl`, `unzip`
  and `xz-utils`;
- when the checkout is present, runs the frozen install, verifies the Inngest
  executable and installs Chromium through `pnpm test:e2e:install`;
- probes Docker by starting `dockerd`, running `hello-world`, writing the result
  and the daemon log tail to `/opt/provena-docker-probe.log`, and stopping the
  daemon again before the snapshot is taken;
- with `PREPULL_SUPABASE_IMAGES=1`, additionally starts and stops the local
  Supabase stack once so its images are in the snapshot. Leave this at `0`
  until the per-session daemon start is verified; if setup then exceeds the
  cache window (about five minutes), set it back to `0`, because an uncached
  script reruns on every session.

The script writes no credentials, resets no database and configures no hosted
project.

## Per-session hook

`.claude/settings.json` registers `scripts/claude-cloud/session-start.sh` as a
`SessionStart` hook on `startup` and `resume`. The script exits immediately
unless `CLAUDE_CODE_REMOTE=true`, so local desktop and CLI sessions are
unaffected. In a cloud session it:

- appends the pinned Node's `bin` directory to `CLAUDE_ENV_FILE` when that
  install exists, so every later Bash command sees Node 24.19.0 even if the
  setup script's symlinks were not applied;
- starts `dockerd` on `unix:///var/run/docker.sock` with
  `/var/run/docker.pid` when `docker info` does not answer, waits up to sixty
  seconds, and reports the version;
- on a container runtime (marker file present) does not start a daemon and
  instead names `provena_prepare_docker` in `scripts/codex/common.sh`, which
  owns the namespace-proving nested start.

It always exits 0. A session without Docker is reported, not blocked; the
repository's own preflights refuse database and browser work later with their
usual messages. Hooks run outside the session's permission classifier, which
is what makes the per-session start possible: the same `dockerd` command issued
by the agent is refused by that classifier even when the operator approves it
in chat. `scripts/claude-cloud/session-start.test.ts` covers the local no-op,
the already-running daemon, the start-and-wait path and the missing-`dockerd`
report with fake executables.

## GitHub access

Install the Claude GitHub App on `provena-eng/provena-os` (an organization
owner may need to approve it). Cloud sessions then clone, push and call `gh`
through Claude's GitHub proxy without a token in the environment. Alternatively,
`/web-setup` in a local Claude Code CLI lends the local `gh` login to cloud
sessions. Do not add a personal access token to the environment variables.

## Verification sequence

Give a fresh cloud session this task after any setup or hook change:

```
Verify this cloud environment. Run each step, fix nothing, and report the exact
output and duration of each.
1. node --version && pnpm --version
2. cat /opt/provena-docker-probe.log | head -n 3 && docker info --format '{{.ServerVersion}}'
3. pnpm install --frozen-lockfile && pnpm check
4. pnpm local:setup && pnpm local:health
5. pnpm check:database:core
6. pnpm local:setup && pnpm test:e2e -- apps/web/e2e/sourcing-checklist.spec.ts
7. pnpm local:sourcing:canary -- preview
Do not commit or open a PR.
```

Expected: `v24.19.0` and `11.24.0`; `DOCKER_OK` in the probe and a server
version from the hook-started daemon; `pnpm check` green (about 12,500 tests
and both builds, roughly 15 minutes on the October probe); the canary preview
listing its sixteen cases with no network, database or credential access.
Steps 4–6 are the unverified part as of this page's status line; record their
result here when they run.

## What cloud sessions can and cannot do

With Docker working, a cloud session can run everything the validation
contract names: `pnpm check`, `pnpm check:database:core`, `pnpm check:foundation`,
`pnpm local:setup` and `pnpm test:e2e`. Serialize database-backed work within a
session, as locally.

A cloud session cannot run anything that needs a live provider: the sourcing
canary's `execute`/`attempt`/`rehearse` modes, the evaluation-corpus recorder,
Company Brain or Role Brain live canaries, and every Instantly or Slack path.
Those read credentials from ignored local files or require operator-confirmed
runs, and the standard environment carries blank keys. If a separate
environment with provider keys is ever created, give it its own name, a
separate OpenAI project key with a spend limit, no Instantly key, and use it
only for sessions whose prompt states what may be spent; its setup script would
also have to write the keys into `apps/workflows/.env.local`, which is where
the local AI scripts read them (`scripts/local/ai-config.ts`).

Two repository conventions do not travel into a cloud session on their own:
commits must carry no AI attribution trailer, and pull requests are merged by
the owner after review, never auto-merged. State both in the task prompt.

## Failure recovery

| Symptom                                     | Action                                                                                            |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `node --version` is 22                      | Setup's symlinks did not apply; check `command -v node` and the setup log, then reset the cache.  |
| Probe log says `DOCKER_START_FAILED`        | Read the daemon log tail in the probe file; the sandbox may have changed. Fall back to GitHub CI. |
| Hook reports Docker did not answer          | Open the named `/tmp/provena-claude-dockerd.*/daemon.log`; do not create or remove marker files.  |
| `local:setup` fails at Supabase image pulls | Add the missing registry host to the custom domains; the error names it.                          |
| Setup exceeds the cache window              | Set `PREPULL_SUPABASE_IMAGES=0`; images then pull on first use in each session.                   |
| Agent asks to start `dockerd` itself        | Not needed; the hook does it. If the hook did not run, the session has more than one repository.  |

To roll back, delete `.claude/settings.json`, `scripts/claude-cloud/` and this
page, and remove the environment in claude.ai. No migration or product data is
involved.

#!/usr/bin/env bash
# Claude Code SessionStart hook. On a Claude cloud session it brings the machine
# to what this checkout needs: the pinned Node, the session environment, the
# frozen install, Chromium, gh with the gh-stack extension and Docker Engine. The environment's cached snapshot
# can lag the repository by days, so every step runs each session and is cheap
# when already satisfied; nothing here has to be copied into claude.ai.
# Local sessions exit at once. It never fails the session: a missing capability
# is reported and the repository's own preflights refuse later.
set -uo pipefail
[[ "${CLAUDE_CODE_REMOTE:-}" == true ]] || exit 0
cd "$(dirname "${BASH_SOURCE[0]}")/../.." || exit 0
log_directory="$(mktemp -d /tmp/provena-claude-session.XXXXXX)"

node_version="$(cat .node-version)"
arch="$(uname -m)"; [[ "$arch" == x86_64 ]] && arch=x64 || arch=arm64
node_home="/opt/node-v${node_version}-linux-${arch}"
if [[ ! -x "$node_home/bin/node" ]]; then
  curl --fail --silent --show-error --location --retry 3 \
    "https://nodejs.org/dist/v${node_version}/node-v${node_version}-linux-${arch}.tar.xz" \
    2>>"${log_directory}/node.log" | tar -xJ -C /opt 2>>"${log_directory}/node.log" ||
    echo "Node ${node_version} could not be installed; see ${log_directory}/node.log"
fi

# Provider credentials from the environment's variables pass through so agents
# can exercise AI and sourcing paths. The switches that send email, replies or
# Slack or LinkedIn messages to real people stay off whatever the variables hold.
session_environment=(
  CI=1 NODE_USE_ENV_PROXY=1 NEXT_TELEMETRY_DISABLED=1 COREPACK_ENABLE_DOWNLOAD_PROMPT=0
  INSTANTLY_PROVIDER_EXECUTION_ENABLED= TRIAGE_REPLY_SEND_ENABLED= SLACK_CLIENT_APPROVAL_ENABLED=
  HEYREACH_MANUAL_REPLY_ENABLED= HEYREACH_DELIVERY_ENABLED=
)
export PATH="$node_home/bin:$PATH" "${session_environment[@]}"
if [[ -n "${CLAUDE_ENV_FILE:-}" ]]; then
  {
    printf 'export PATH=%q:"$PATH"\n' "$node_home/bin"
    printf 'export %s\n' "${session_environment[@]}"
  } >>"$CLAUDE_ENV_FILE"
fi

if corepack enable pnpm >>"${log_directory}/install.log" 2>&1 &&
  pnpm install --frozen-lockfile >>"${log_directory}/install.log" 2>&1; then
  echo "Dependencies match pnpm-lock.yaml."
else
  echo "pnpm install failed; see ${log_directory}/install.log"
fi
if ! pnpm test:e2e:install >"${log_directory}/chromium.log" 2>&1; then
  echo "Chromium install failed (check network access); see ${log_directory}/chromium.log"
fi

# gh stack opens GitHub's native Stacks of pull requests. The session's GitHub
# proxy carries only git, so gh, and installing an extension, need GH_TOKEN
# from the environment's variables; without one there is nothing to set up.
if [[ -z "${GH_TOKEN:-}" ]]; then
  echo "GH_TOKEN is not set; gh and gh stack cannot reach GitHub in this session."
else
  command -v gh >/dev/null ||
    DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends gh \
      >"${log_directory}/gh.log" 2>&1
  if ! command -v gh >/dev/null; then
    echo "gh could not be installed; see ${log_directory}/gh.log"
  elif [[ "$(gh extension list 2>/dev/null)" == *github/gh-stack* ]] ||
    gh extension install github/gh-stack >"${log_directory}/gh-stack.log" 2>&1; then
    echo "gh stack is ready."
  else
    echo "gh stack could not be installed; see ${log_directory}/gh-stack.log"
  fi
fi

if timeout 5 docker info >/dev/null 2>&1; then
  echo "Docker Engine is already running."
  exit 0
fi
if ! command -v dockerd >/dev/null; then
  echo "Docker Engine is not installed; database and browser checks are unavailable here."
  exit 0
fi
if [[ -f /.dockerenv || -f /run/.containerenv ]]; then
  # A container needs the namespace-proving nested start the Codex scripts own.
  echo "Container runtime detected; run: source scripts/codex/common.sh && provena_prepare_docker"
  exit 0
fi

# The daemons' default run directory; the hook test points it at a fixture.
run_directory="${PROVENA_DOCKER_RUN_DIRECTORY:-/var/run}"
# A resumed session keeps the PID files of daemons that did not survive, and the
# recorded PID can since belong to an unrelated process. dockerd and containerd
# treat any live PID as a running daemon and refuse to start, so a file is
# removed only while no daemon runs and its PID is not a dockerd or containerd.
# Without ps and pgrep that cannot be told, so the files stay.
if command -v ps >/dev/null && command -v pgrep >/dev/null &&
  ! pgrep -x 'dockerd|containerd' >/dev/null; then
  for pid_file in "$run_directory/docker.pid" "$run_directory/docker/containerd/containerd.pid"; do
    [[ -f "$pid_file" ]] || continue
    read -r recorded_pid <"$pid_file" || true
    if [[ "${recorded_pid:-}" =~ ^[0-9]+$ ]] &&
      [[ "$(ps -o comm= -p "$recorded_pid" 2>/dev/null)" =~ ^(dockerd|containerd)$ ]]; then
      continue
    fi
    rm -f "$pid_file" && echo "Removed stale Docker PID file ${pid_file}."
  done
fi

nohup dockerd --host=unix:///var/run/docker.sock --pidfile="$run_directory/docker.pid" \
  >"${log_directory}/daemon.log" 2>&1 </dev/null &
daemon_pid=$!
# A wall-clock deadline, not an attempt count, keeps the wait bounded even when
# each probe is slow.
deadline=$((SECONDS + 60))
while ((SECONDS < deadline)); do
  # docker info prints its template even while the daemon is still starting.
  if version="$(timeout 2 docker info --format '{{.ServerVersion}}' 2>/dev/null)" &&
    [[ -n "$version" ]]; then
    echo "Docker Engine ${version} started."
    exit 0
  fi
  if ! kill -0 "$daemon_pid" 2>/dev/null; then
    echo "Docker Engine exited during startup; diagnostics: ${log_directory}/daemon.log"
    exit 0
  fi
  sleep 1
done
echo "Docker Engine did not answer within 60s; diagnostics: ${log_directory}/daemon.log"
exit 0

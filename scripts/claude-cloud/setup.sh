#!/usr/bin/env bash
# Setup script for Claude Code on the web (claude.ai/code). The environment's
# Setup script field holds only this pointer, so changes here ship by PR:
#
#   f="$(git rev-parse --show-toplevel 2>/dev/null || true)/scripts/claude-cloud/setup.sh"; [ -f "$f" ] || f="$(find /home /root /workspace -maxdepth 6 -path '*/scripts/claude-cloud/setup.sh' -print -quit 2>/dev/null || true)"; if [ -n "$f" ] && [ -f "$f" ]; then bash "$f" || echo "Provena setup failed; the SessionStart hook will retry."; else echo "Provena setup script not found; the SessionStart hook prepares the session."; fi
#
# claude.ai runs the field with errexit from outside the checkout, so every
# lookup tolerates failure and a failed setup never blocks the session.
# The variables field stays empty: session-start.sh sets the session
# environment. Setup runs as root on Ubuntu 24.04 and its filesystem snapshot is
# reused for days, so it only warms that snapshot; the hook repeats every
# repository-dependent step in each session.
set -eo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
DEBIAN_FRONTEND=noninteractive apt-get update -qq || true
DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
  jq ripgrep curl unzip xz-utils || true

# The daemons' default run directory; the setup test points it at a fixture.
run_directory="${PROVENA_DOCKER_RUN_DIRECTORY:-/var/run}"
daemon_pid_file="$run_directory/docker.pid"
containerd_pid_file="$run_directory/docker/containerd/containerd.pid"
recorded_pid() {
  local pid=''
  [[ -f "$1" ]] && read -r pid <"$1"
  echo "$pid"
}
is_running() { [[ "$1" =~ ^[0-9]+$ && "$(ps -o comm= -p "$1" 2>/dev/null)" == "$2" ]]; }

existing_daemon="$(recorded_pid "$daemon_pid_file")"
is_running "$existing_daemon" dockerd || existing_daemon=''

CLAUDE_CODE_REMOTE=true CLAUDE_ENV_FILE='' bash scripts/claude-cloud/session-start.sh

# Daemons do not survive the snapshot, so stop the one the hook started. The
# wait must outlast containerd's shutdown too: a PID file the snapshot keeps can
# name a reused PID in a resumed session, and dockerd then refuses to start.
daemon="$(recorded_pid "$daemon_pid_file")"
if is_running "$daemon" dockerd && [[ "$daemon" != "$existing_daemon" ]]; then
  containerd="$(recorded_pid "$containerd_pid_file")"
  kill -TERM "$daemon" 2>/dev/null || true
  deadline=$((SECONDS + 30))
  until ! is_running "$daemon" dockerd && ! is_running "$containerd" containerd &&
    [[ ! -e "$daemon_pid_file" && ! -e "$containerd_pid_file" ]]; do
    if ((SECONDS >= deadline)); then
      echo "Docker Engine had not fully stopped after 30s; session-start.sh removes the stale PID files it leaves."
      break
    fi
    sleep 1
  done
fi
echo "SETUP COMPLETE"

#!/usr/bin/env bash
# Claude Code SessionStart hook. On a Claude cloud session it puts the pinned
# Node on PATH and starts Docker Engine, which does not survive the environment
# snapshot. Local sessions exit at once. It never fails the session: a missing
# capability is reported and the repository's own preflights refuse later.
set -uo pipefail
[[ "${CLAUDE_CODE_REMOTE:-}" == true ]] || exit 0
cd "$(dirname "${BASH_SOURCE[0]}")/../.." || exit 0

node_version="$(cat .node-version)"
arch="$(uname -m)"; [[ "$arch" == x86_64 ]] && arch=x64 || arch=arm64
node_home="/opt/node-v${node_version}-linux-${arch}"
if [[ -x "$node_home/bin/node" && -n "${CLAUDE_ENV_FILE:-}" ]]; then
  printf 'export PATH=%q:"$PATH"\n' "$node_home/bin" >> "$CLAUDE_ENV_FILE"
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

log_directory="$(mktemp -d /tmp/provena-claude-dockerd.XXXXXX)"
nohup dockerd --host=unix:///var/run/docker.sock --pidfile=/var/run/docker.pid \
  >"${log_directory}/daemon.log" 2>&1 </dev/null &
# A wall-clock deadline, not an attempt count, keeps the wait inside the hook's
# 90-second timeout in .claude/settings.json even when each probe is slow.
deadline=$((SECONDS + 60))
while ((SECONDS < deadline)); do
  if timeout 2 docker info --format 'Docker Engine {{.ServerVersion}} started.' 2>/dev/null; then
    exit 0
  fi
  sleep 1
done
echo "Docker Engine did not answer within 60s; diagnostics: ${log_directory}/daemon.log"
exit 0

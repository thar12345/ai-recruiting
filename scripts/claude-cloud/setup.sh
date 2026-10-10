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

CLAUDE_CODE_REMOTE=true CLAUDE_ENV_FILE='' bash scripts/claude-cloud/session-start.sh

# Daemons do not survive the snapshot; stop the one the hook started.
if [[ -f /var/run/docker.pid ]]; then
  kill "$(cat /var/run/docker.pid)" 2>/dev/null || true
  sleep 2
fi
echo "SETUP COMPLETE"

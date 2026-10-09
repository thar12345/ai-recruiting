#!/usr/bin/env bash
# Environment setup script for Claude Code on the web (claude.ai/code).
# Paste this file's contents into the environment's "Setup script" field; the
# repository may not be cloned yet when it runs. Runs as root on Ubuntu 24.04.
# Keep it under about five minutes so the filesystem snapshot is cached.
# No secrets belong here. Docker Engine is started per session by
# scripts/claude-cloud/session-start.sh, because daemons do not survive the snapshot.
set -eo pipefail
export DEBIAN_FRONTEND=noninteractive CI=1 NO_COLOR=1
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0 NEXT_TELEMETRY_DISABLED=1 NODE_USE_ENV_PROXY=1

# 1 pre-pulls the pinned Supabase images into the snapshot. Off by default: the
# pull is several gigabytes and can push setup past the cache window, after which
# the whole script reruns on every session.
PREPULL_SUPABASE_IMAGES="${PREPULL_SUPABASE_IMAGES:-0}"

# The image ships Node 20-22 with 22 first on PATH; this repository pins 24.19.0.
NODE_VERSION=24.19.0
arch="$(uname -m)"; [[ "$arch" == x86_64 ]] && arch=x64 || arch=arm64
node_home="/opt/node-v${NODE_VERSION}-linux-${arch}"
if [[ ! -x "$node_home/bin/node" ]]; then
  curl --fail --silent --show-error --location --retry 3 \
    "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-${arch}.tar.xz" \
    | tar -xJ -C /opt
fi
# Replace the image's Node where PATH already finds it, so no PATH edit is needed.
image_bin="$(dirname "$(command -v node)")"
for bin in node npm npx corepack; do
  ln -sfn "$node_home/bin/$bin" "$image_bin/$bin"
  ln -sfn "$node_home/bin/$bin" "/usr/local/bin/$bin"
done
hash -r
if [[ "$(node --version)" != "v${NODE_VERSION}" ]]; then
  echo "WARNING: node resolves to $(node --version), expected v${NODE_VERSION}" >&2
fi
corepack enable pnpm --install-directory /usr/local/bin || true

apt-get update -qq || true
apt-get install -y --no-install-recommends jq ripgrep curl unzip xz-utils || true

# Repository dependencies, only when the checkout is already present at setup time.
repo="$(git rev-parse --show-toplevel 2>/dev/null || true)"
if [[ -n "$repo" && -f "$repo/.node-version" && -f "$repo/pnpm-lock.yaml" ]]; then
  cd "$repo"
  corepack install || true
  pnpm install --frozen-lockfile
  pnpm exec inngest version || echo "WARNING: inngest binary missing after install" >&2
  pnpm test:e2e:install || echo "WARNING: Playwright browser install failed (check the network allowlist)" >&2
else
  echo "Repository not present during setup; the session installs dependencies itself."
fi

# Docker capability probe. Setup runs as root outside the session's permission
# classifier, so this is where Docker support is proven. The first session reads
# the result; the probe daemon is stopped before the snapshot is taken.
probe=/opt/provena-docker-probe.log
: > "$probe"
docker_up=0
if command -v dockerd >/dev/null; then
  nohup dockerd --host=unix:///var/run/docker.sock --pidfile=/var/run/docker.pid \
    >/tmp/provena-probe-dockerd.log 2>&1 </dev/null &
  for _ in $(seq 1 30); do timeout 2 docker info >/dev/null 2>&1 && break; sleep 1; done
  if timeout 2 docker info --format 'DOCKER_OK server {{.ServerVersion}} storage {{.Driver}}' >>"$probe" 2>&1; then
    docker_up=1
    docker run --rm hello-world >>"$probe" 2>&1 || echo "DOCKER_RUN_FAILED" >>"$probe"
  else
    echo "DOCKER_START_FAILED" >>"$probe"
  fi
  tail -n 40 /tmp/provena-probe-dockerd.log >>"$probe" 2>/dev/null || true
else
  echo "DOCKERD_MISSING" >>"$probe"
fi

if [[ "$PREPULL_SUPABASE_IMAGES" == 1 && "$docker_up" == 1 && -n "$repo" ]]; then
  (cd "$repo" \
    && pnpm exec supabase start --ignore-health-check >/dev/null 2>&1 || true
     pnpm exec supabase stop --no-backup >/dev/null 2>&1 || true)
  echo "Supabase images pre-pulled: $(docker images --format '{{.Repository}}' | grep -c supabase || echo 0)" >>"$probe"
fi

if [[ "$docker_up" == 1 ]]; then
  kill "$(cat /var/run/docker.pid 2>/dev/null)" 2>/dev/null || true
  sleep 2
fi

echo "node $(node --version)  pnpm $(pnpm --version 2>/dev/null || echo missing)"
echo "docker probe: $(head -n 1 "$probe")"
echo "SETUP COMPLETE"

#!/usr/bin/env bash

provena_fail() {
  printf '%s\n' "$*" >&2
  exit 1
}

provena_prepare_tools() {
  cd "$(dirname "${BASH_SOURCE[0]}")/../.." || provena_fail 'Repository directory is unavailable.'
  local node_version
  node_version="$(cat .node-version)"
  [[ "$(node --version)" == "v${node_version}" ]] ||
    provena_fail "Set the Codex environment Node version to ${node_version}, including the agent phase."
  corepack enable pnpm
  corepack install
  pnpm install --frozen-lockfile
  # An ignore-scripts install can link successfully without this executable.
  pnpm exec inngest version
  pnpm test:e2e:install
}

provena_prepare_docker() {
  # Match the repository wrapper: inherited endpoint overrides are not authority.
  local docker_variable
  while IFS= read -r docker_variable; do
    unset "$docker_variable"
  done < <(compgen -A variable DOCKER_)
  if ! command -v docker >/dev/null; then
    bash scripts/codex/install-docker.sh
  fi
  if timeout 10 docker info --format '{{.ServerVersion}}' >/dev/null 2>&1; then
    return
  fi
  [[ -f /.dockerenv || -f /run/.containerenv ]] ||
    provena_fail "Start Docker Engine on this host, then rerun this script."
  [[ "$(id -u)" == 0 ]] ||
    provena_fail "Starting and inspecting nested Docker requires root inside the disposable container."
  command -v dockerd >/dev/null ||
    provena_fail "Docker CLI is installed but dockerd is missing. Install Docker Engine in the environment."
  local endpoint log_directory daemon_pid attempt
  endpoint="$(docker context inspect --format '{{.Endpoints.docker.Host}}')"
  [[ "$endpoint" == unix:///var/run/docker.sock || "$endpoint" == unix:///run/docker.sock ]] ||
    provena_fail "Select a Docker context for the local /var/run/docker.sock before starting the daemon."
  [[ ! -S /var/run/docker.sock || -f /run/provena-codex-docker.started ]] ||
    provena_fail "An existing Docker socket is unreachable. Resolve its daemon or permissions; this script will not replace it."
  log_directory="$(mktemp -d /tmp/provena-codex-docker.XXXXXX)"
  chmod 700 "$log_directory"
  nohup dockerd --host=unix:///var/run/docker.sock --pidfile=/var/run/docker.pid \
    >"${log_directory}/daemon.log" 2>&1 </dev/null &
  daemon_pid=$!
  for ((attempt = 0; attempt < 30; attempt++)); do
    if timeout 2 docker info --format '{{.ServerVersion}}' >/dev/null 2>&1; then
      touch /run/provena-codex-docker.started
      return
    fi
    kill -0 "$daemon_pid" 2>/dev/null || break
    sleep 1
  done
  provena_fail "Nested Docker could not start. The platform must permit Docker namespaces, mounts, cgroups and networking. Private diagnostics: ${log_directory}/daemon.log"
}

provena_provider_free() {
  export OPENAI_API_KEY='' INSTANTLY_API_KEY=''
  export INSTANTLY_PROVIDER_EXECUTION_ENABLED=''
  export A4_STRATEGY_GENERATION_AI_ENABLED='' A4_STRATEGY_AGENT_AI_ENABLED=''
  export A4_STRATEGY_POOL_PROBE_ENABLED=''
  export A5_SOURCING_SEARCH_ENABLED='' A5_CANDIDATE_SCORING_AI_ENABLED='' A5_STRATEGY_EXPANSION_AI_ENABLED=''
  export A5_STRATEGY_FEEDBACK_REVIEW_AI_ENABLED=''
  export A5_EMPLOYER_FACTS_ENABLED='' A5_COMPANY_EVENTS_FEED_ENABLED='' A5_COMPANY_EVENTS_FEED_URL=''
  export A5_SIGNAL_PROBE_ENABLED=''
  export A5_COMPANY_COHORT_ROUTE_ENABLED=''
  export A5_PERSON_ENRICH_ENABLED='' A5_GITHUB_ENRICH_ENABLED=''
  export NEXT_TELEMETRY_DISABLED=1 COREPACK_ENABLE_DOWNLOAD_PROMPT=0
}

#!/usr/bin/env bash
# Install script for the Codex cloud VM environment, which checks the repository
# out at /workspace/provena-os. The environment's Install script field holds only
# this pointer, so changes here ship by PR:
#   bash /workspace/provena-os/scripts/codex/install.sh
# AGENTS.md tells agent shells to source the env.sh it writes.
# Tool state lives beside the checkout, never inside it. This runtime already
# has Chromium's system libraries, so only the browser itself is installed.
set -euo pipefail
# shellcheck source=scripts/codex/common.sh
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"
[[ $# == 0 ]] || provena_fail 'Usage: bash scripts/codex/install.sh'
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
[[ "$(node --version)" == "v$(cat .node-version)" ]] ||
  provena_fail "Set the environment's Node version to $(cat .node-version)."
tools="$(cd .. && pwd)/.provena-tools"
mkdir -p "$tools/bin" "$tools/corepack"

# Provider credentials from the environment's variables pass through so agents
# can exercise AI and sourcing paths. The switches that send email, replies or
# Slack messages to real people stay off whatever the variables hold.
{
  printf 'export PATH=%q:"$PATH"\n' "$tools/bin"
  printf 'export %s=%q\n' \
    COREPACK_HOME "$tools/corepack" \
    PNPM_HOME "$tools/pnpm" \
    XDG_DATA_HOME "$tools/data" \
    XDG_CACHE_HOME "$tools/cache" \
    npm_config_cache "$tools/npm-cache" \
    npm_config_store_dir "$tools/pnpm-store" \
    PLAYWRIGHT_BROWSERS_PATH "$tools/playwright"
  printf 'export %s\n' COREPACK_ENABLE_DOWNLOAD_PROMPT=0 NEXT_TELEMETRY_DISABLED=1 \
    NODE_USE_ENV_PROXY=1 INSTANTLY_PROVIDER_EXECUTION_ENABLED= \
    TRIAGE_REPLY_SEND_ENABLED= SLACK_CLIENT_APPROVAL_ENABLED= \
    HEYREACH_MANUAL_REPLY_ENABLED= HEYREACH_DELIVERY_ENABLED=
  # shellcheck disable=SC2016 # Expanded when env.sh is sourced.
  printf '%s\n' 'export NO_PROXY="localhost,127.0.0.1,::1${NO_PROXY:+,$NO_PROXY}"' \
    'export no_proxy="$NO_PROXY"'
} >"$tools/env.sh"
# shellcheck source=/dev/null
source "$tools/env.sh"

corepack enable --install-directory "$tools/bin" pnpm
corepack install
[[ "$(pnpm --version)" == "$(sed -n 's/^ *"packageManager": "pnpm@\([0-9.]*\)+.*/\1/p' package.json)" ]] ||
  provena_fail "pnpm $(pnpm --version) does not match package.json packageManager."
pnpm install --frozen-lockfile
pnpm db:generate
pnpm --filter @provena/web exec playwright install --no-shell chromium
pnpm --filter @provena/web exec node --input-type=module -e 'import { chromium } from "@playwright/test"; const browser = await chromium.launch({ channel: "chromium", headless: true }); console.log("CHROMIUM_SMOKE_PASSED " + browser.version()); await browser.close();'
echo "Codex tooling ready. Agent shells load ${tools}/env.sh."

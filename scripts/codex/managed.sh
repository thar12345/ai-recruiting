#!/usr/bin/env bash
# Tooling bootstrap for the managed Ubuntu image, which cannot run this repo's Docker stack.
set +x
set -eo pipefail
export CI=1 NO_COLOR=1 TERM=dumb
[[ $# == 0 ]] || { echo 'Usage: bash scripts/codex/managed.sh' >&2; exit 1; }
[[ "$(id -u)" == 0 && -f /root/.nvm/nvm.sh ]] || {
  echo 'This script is for the root-owned managed Codex Ubuntu environment.' >&2
  exit 1
}
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
source /root/.nvm/nvm.sh
provena_node_version="$(cat .node-version)"
nvm install "$provena_node_version"
nvm alias default "$provena_node_version"
nvm use "$provena_node_version"

# Setup exports alone do not reach later agent shells. This file contains no
# credentials; it keeps the real-send switches off in agent shells as well.
printf 'export PATH=%q:/opt/provena-tools/bin:/opt/provena-tools/node_modules/.bin:"$PATH"\n' "$NVM_BIN" > /root/.provena-codex-env.sh
cat >> /root/.provena-codex-env.sh <<'ENV'
export NODE_USE_ENV_PROXY=1
export NO_PROXY="localhost,127.0.0.1,::1${NO_PROXY:+,$NO_PROXY}"
export no_proxy="$NO_PROXY"
export GH_PROMPT_DISABLED=1 GH_PAGER=cat AWS_PAGER=''
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0 NEXT_TELEMETRY_DISABLED=1
export INSTANTLY_PROVIDER_EXECUTION_ENABLED= TRIAGE_REPLY_SEND_ENABLED= SLACK_CLIENT_APPROVAL_ENABLED=
export HEYREACH_MANUAL_REPLY_ENABLED= HEYREACH_DELIVERY_ENABLED=
ENV
for provena_profile in /root/.bashrc /root/.profile; do
  grep -Fqx 'source /root/.provena-codex-env.sh' "$provena_profile" ||
    printf '\nsource /root/.provena-codex-env.sh\n' >> "$provena_profile"
done
export BASH_ENV=/root/.provena-codex-env.sh
source "$BASH_ENV"
source scripts/codex/common.sh
provena_outbound_off

# Vercel matches the deployment workflows; Sentry matches the application's lockfile.
# Keep operational CLIs outside application dependencies and install no account credentials.
mkdir -p /opt/provena-tools
# This app needs Ubuntu packages only. An unrelated image source (for example LLVM)
# must not break apt-get inside Playwright, so apt reads only the file holding the
# Ubuntu entries. Images have shipped them in either file; with neither, apt keeps
# the image's own sources. Keep source files and signature checks intact.
for provena_ubuntu_sources in /etc/apt/sources.list.d/ubuntu.sources /etc/apt/sources.list; do
  if [[ -r "$provena_ubuntu_sources" ]] && grep -Eq '^(URIs:|deb )' "$provena_ubuntu_sources"; then
    printf 'Dir::Etc::sourcelist "%s";\nDir::Etc::sourceparts "-";\n' "$provena_ubuntu_sources" \
      > /opt/provena-tools/apt.conf
    export APT_CONFIG=/opt/provena-tools/apt.conf
    break
  fi
done
printf '%s\n' '{"private":true,"allowScripts":{"@sentry/cli":true,"esbuild":true,"fsevents":false}}' > /opt/provena-tools/package.json
npm install --prefix /opt/provena-tools --no-save --package-lock=false --no-audit --no-fund --strict-allow-scripts \
  vercel@59.3.0 @sentry/cli@2.58.6
apt-get update -qq
DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends jq ripgrep curl unzip
command -v gh >/dev/null || DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends gh
if ! aws --version 2>/dev/null | grep -q '^aws-cli/2.36.32 '; then
  provena_aws_arch="$(uname -m)"
  [[ "$provena_aws_arch" == x86_64 || "$provena_aws_arch" == aarch64 ]] || provena_fail 'Unsupported AWS CLI architecture.'
  provena_aws_directory="$(mktemp -d /tmp/provena-aws-cli.XXXXXX)"
  trap 'rm -rf "$provena_aws_directory"' EXIT
  curl --fail --silent --show-error --location --retry 3 \
    "https://awscli.amazonaws.com/awscli-exe-linux-${provena_aws_arch}-2.36.32.zip" \
    --output "${provena_aws_directory}/aws.zip"
  unzip -q "${provena_aws_directory}/aws.zip" -d "$provena_aws_directory"
  "${provena_aws_directory}/aws/install" --install-dir /opt/provena-tools/aws \
    --bin-dir /opt/provena-tools/bin --update
fi

provena_prepare_tools
node --version
bash -lc 'node --version; command -v vercel; command -v sentry-cli'
for provena_cli in gh vercel sentry-cli aws; do
  printf 'Checking %s...\n' "$provena_cli"
  timeout 30 "$provena_cli" --version </dev/null 2>&1 | cat
done
pnpm exec supabase --version </dev/null | cat
pnpm exec inngest version </dev/null | cat
pnpm --filter @provena/web exec node --input-type=module -e 'import { chromium } from "@playwright/test"; const browser = await chromium.launch({ channel: "chromium", headless: true }); console.log("CHROMIUM_SMOKE_PASSED " + browser.version()); await browser.close();'
if timeout 15 gh api --hostname github.com repos/provena-eng/provena-os/actions/runs --method GET -f per_page=1 >/dev/null 2>&1; then
  echo 'GITHUB_ACTIONS_READ_CONFIGURED: verify access and authorized pushes in the agent phase.'
else
  echo 'GITHUB_ACTIONS_READ_UNAVAILABLE: agent-phase GitHub authentication still needs configuration.'
fi
echo 'TOOLING READY. Docker, Supabase services, pgTAP and database-backed browser acceptance remain unavailable in this managed runtime. Use GitHub CI for that validation.'

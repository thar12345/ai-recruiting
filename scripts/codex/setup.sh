#!/usr/bin/env bash
set -euo pipefail
# shellcheck source=scripts/codex/common.sh
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"
[[ $# == 0 ]] || provena_fail 'Usage: bash scripts/codex/setup.sh'
provena_provider_free
provena_prepare_tools
provena_prepare_docker
pnpm local:setup
pnpm local:health
printf '%s\n' 'Provena is ready. Run pnpm dev for the app, or run the repository test lanes with app servers stopped.'

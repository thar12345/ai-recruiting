#!/usr/bin/env bash
set -euo pipefail
# shellcheck source=scripts/codex/common.sh
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"
[[ $# == 0 ]] || provena_fail 'Usage: bash scripts/codex/maintenance.sh'
provena_provider_free
provena_prepare_tools
provena_prepare_docker
pnpm supabase:start
if ! pnpm local:health; then
  provena_fail 'The cached database needs attention. To rebuild disposable data for this branch, run bash scripts/codex/setup.sh. Maintenance does not reset data.'
fi
for environment_file in .env.local apps/web/.env.local apps/workflows/.env.local; do
  [[ -f "$environment_file" ]] ||
    provena_fail 'Generated local configuration is missing. Run bash scripts/codex/setup.sh to rebuild the disposable environment.'
done
printf '%s\n' 'Provena cached services and database access are ready; application servers start on demand.'

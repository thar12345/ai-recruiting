#!/usr/bin/env bash
set -euo pipefail
[[ $# == 0 ]] || { printf '%s\n' 'Usage: bash scripts/codex/install-docker.sh' >&2; exit 2; }
[[ -f /.dockerenv || -f /run/.containerenv ]] && [[ "$(id -u)" == 0 ]] || {
  printf '%s\n' 'This installer is only for a root-owned disposable Linux container. Provision native hosts separately.' >&2
  exit 1
}
# shellcheck source=/dev/null
source /etc/os-release
[[ "$ID" == ubuntu && "$VERSION_ID" == 24.04 ]] || {
  printf '%s\n' 'The installer supports Ubuntu 24.04 only. Use the platform package manager for other images.' >&2
  exit 1
}
if command -v docker >/dev/null || command -v dockerd >/dev/null; then
  printf '%s\n' 'Docker is already installed. This installer will not replace an existing installation.' >&2
  exit 1
fi
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install --yes --no-install-recommends ca-certificates curl
install -m 0755 -d /etc/apt/keyrings
curl --fail --silent --show-error --location --max-time 60 \
  https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/provena-docker.asc
chmod a+r /etc/apt/keyrings/provena-docker.asc
cat > /etc/apt/sources.list.d/provena-docker.sources <<EOF
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: noble
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/provena-docker.asc
EOF
apt-get update
docker_package_version='5:29.7.2-1~ubuntu.24.04~noble'
apt-get install --yes --no-install-recommends \
  "docker-ce=${docker_package_version}" "docker-ce-cli=${docker_package_version}" \
  containerd.io docker-buildx-plugin docker-compose-plugin
printf '%s\n' 'Docker Engine is installed. Run bash scripts/codex/setup.sh to start and verify it.'

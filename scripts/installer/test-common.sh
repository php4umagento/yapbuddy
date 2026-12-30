#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/common.sh"

# Keep the fixtures independent of any Docker context on the test machine.
docker() {
  case "$*" in
    'compose up --help') printf '%s\n' '  --wait-timeout int' ;;
    info) [[ "${fixture_daemon:-ready}" == ready ]] ;;
    'context inspect --format {{.Endpoints.docker.Host}}') echo 'unix:///tmp/yapbuddy-test.sock' ;;
    *) return 1 ;;
  esac
}
unset DOCKER_HOST DOCKER_CONTEXT
installer_preflight
if fixture_daemon=stopped installer_preflight 2>/dev/null; then
  echo 'Expected preflight to fail with the engine stopped' >&2
  exit 1
fi
if DOCKER_HOST=ssh://example.invalid installer_preflight 2>/dev/null; then
  echo 'Expected preflight to reject a remote engine' >&2
  exit 1
fi
if installer_choose 'Fixture' First Second </dev/null; then
  echo 'Expected the menu to require a terminal' >&2
  exit 1
fi
if installer_confirm 'Fixture' </dev/null; then
  echo 'Expected confirmation to require a terminal' >&2
  exit 1
fi

#!/usr/bin/env bash
# Run only in a fresh, disposable CI checkout with Docker and Node deps.
set -euo pipefail
cd "$(dirname "$0")/../.."
[[ "${YB_DISPOSABLE:-}" == 1 && ! -e deploy/.env && ! -e backups ]] || {
  echo 'Use a fresh checkout and set YB_DISPOSABLE=1' >&2
  exit 1
}

cleanup() {
  if [[ -f deploy/.env ]]; then
    docker compose --env-file deploy/.env -f deploy/compose.yml down --volumes
  fi
}
trap cleanup EXIT

./yapbuddy setup local
./yapbuddy doctor
if [[ "${YB_INSTALLER_WEB_TEST:-0}" == 1 ]]; then
  PLAYWRIGHT_BASE_URL=http://localhost:8080 pnpm --filter @yapbuddy/web test:e2e self-host-recovery.spec.ts
fi
node scripts/smoke-owner.mjs
./yapbuddy seal
if grep -q '^OWNER_BOOTSTRAP_TOKEN=' deploy/.env; then
  echo 'Owner token remains after seal' >&2
  exit 1
fi
./yapbuddy stop
./yapbuddy start
./yapbuddy doctor
./yapbuddy backup
archives=(backups/*.tar.gz)
[[ "${#archives[@]}" -eq 1 && -f "${archives[0]}" ]]
cleanup
mv deploy/.env backups/verified-original.env
./yapbuddy restore "${archives[0]}"
./yapbuddy doctor
curl --max-time 10 --retry 5 --retry-connrefused -fsS http://localhost:8080/api/config/public |
  node --input-type=module -e '
    import assert from "node:assert/strict";
    import { readFileSync } from "node:fs";
    assert.equal(JSON.parse(readFileSync(0, "utf8")).auth.bootstrapRequired, false);
  '

#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
real_docker="$(command -v docker || true)"
fixture="$(mktemp -d)/export with spaces"
trap 'rm -rf "$(dirname "$fixture")"' EXIT
mkdir -p "$fixture/deploy" "$fixture/bin"
cp "$ROOT/setup.sh" "$ROOT/yapbuddy" "$fixture/"
cp "$ROOT/deploy/.env.example" "$fixture/deploy/"
cp "$ROOT/deploy/"compose*.yml "$fixture/deploy/"
cp -R "$ROOT/scripts" "$fixture/"
chmod -x "$fixture/yapbuddy"
cat > "$fixture/bin/docker" <<'DOCKER'
#!/usr/bin/env bash
case "$*" in
  'compose version') echo 'Docker Compose version v2.39.0' ;;
  'compose up --help') echo '  --wait-timeout int' ;;
  'context inspect --format {{.Endpoints.docker.Host}}') echo 'unix:///tmp/yapbuddy-test.sock' ;;
  info) : ;;
  *' config -q') : ;;
  *) printf 'Unexpected Docker invocation: %s\n' "$*" >&2
     touch "${YB_TEST_DOCKER_UNEXPECTED:?}"
     exit 1 ;;
esac
DOCKER
chmod +x "$fixture/bin/docker"
cd "$fixture"
export PATH="$fixture/bin:$PATH" SETUP_CONFIG_ONLY=1
export YB_TEST_DOCKER_UNEXPECTED="$fixture/unexpected-docker"
unset DOCKER_HOST DOCKER_CONTEXT
bash ./yapbuddy --help >/dev/null
bash ./yapbuddy version >/dev/null
bash ./yapbuddy flash --help >/dev/null

bash ./yapbuddy setup domain buddy.example.org
grep -Fxq 'EDGE_BIND=0.0.0.0:80' deploy/.env
if [[ -n "$real_docker" ]] && "$real_docker" compose version >/dev/null 2>&1; then
  "$real_docker" compose --env-file deploy/.env -f deploy/compose.yml -f deploy/compose.https.yml config -q
fi
cp deploy/.env original
for entry in cli legacy; do
  if [[ "$entry" == cli ]]; then command=(bash ./yapbuddy setup); else command=(bash ./setup.sh); fi
  if "${command[@]}" local; then
    echo "$entry accepted a local request for an existing public configuration" >&2
    exit 1
  fi
  cmp original deploy/.env
done
mv deploy/.env domain.env
bash ./setup.sh lan buddy.example.org
grep -Fxq 'EDGE_BIND=127.0.0.1:8080' deploy/.env
grep -Fxq 'CORE_URL=wss://buddy.example.org/ws' deploy/.env
if [[ -n "$real_docker" ]] && "$real_docker" compose version >/dev/null 2>&1; then
  "$real_docker" compose --env-file deploy/.env -f deploy/compose.yml config -q
fi
cp deploy/.env original
bash ./yapbuddy setup lan buddy.example.org
cmp original deploy/.env
if bash ./yapbuddy setup lan another.example.org; then
  echo 'Expected setup to reject a different hostname' >&2
  exit 1
fi
cmp original deploy/.env
if EDGE_BIND=0.0.0.0:80 bash ./yapbuddy setup lan buddy.example.org; then
  echo 'Expected setup to reject environment overrides' >&2
  exit 1
fi
cmp original deploy/.env
mv deploy/.env lan.env
bash ./setup.sh 1
grep -Fxq 'APP_URL=http://localhost:8080' deploy/.env
grep -Fxq 'EDGE_BIND=127.0.0.1:8080' deploy/.env
cp deploy/.env original
bash ./yapbuddy setup local
cmp original deploy/.env
if bash ./yapbuddy uninstall </dev/null; then
  echo 'Uninstall ran without a terminal' >&2
  exit 1
fi
cmp original deploy/.env
test ! -e "$YB_TEST_DOCKER_UNEXPECTED"

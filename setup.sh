#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
umask 077
echo 'Self-hosted YapBuddy is provided AS IS, without warranty, to the extent permitted by law. Read DISCLAIMER.md and LICENSE before use.'
docker compose version >/dev/null
if [[ -e deploy/.env && "${1:-}" == lan ]]; then
  grep -qx 'EDGE_BIND=127.0.0.1:8080' deploy/.env && grep -q '^APP_URL=https://' deploy/.env &&
    { [[ -z "${2:-}" ]] || grep -Fxq "APP_URL=https://$2" deploy/.env; } ||
    { echo 'Existing configuration differs. Nothing started. See docs/LAN.md to switch safely.' >&2; exit 1; }
fi
if [[ ! -e deploy/.env ]]; then
  mode="${1:-}"
  if [[ -z "$mode" ]]; then
    printf '1. This computer (browser only)\n2. Public internet with automatic HTTPS\n3. Private home or office LAN (requires a private HTTPS proxy on this computer, see docs/LAN.md)\n'
    read -rp 'Choose [1] ' mode
  fi
  bind=127.0.0.1:8080 site=:80 url=http://localhost:8080
  case "${mode:-1}" in
    1|local) ;;
    2|3|domain|proxy|lan)
      domain="${2:-}"
      [[ -n "$domain" ]] || read -rp 'DNS name, without https:// or path ' domain
      [[ "$domain" =~ ^[a-zA-Z0-9]([a-zA-Z0-9.-]*[a-zA-Z0-9])?\.[a-zA-Z]{2,}$ ]] || { echo 'Invalid domain'; exit 1; }
      url="https://$domain"
      if [[ "$mode" == 2 || "$mode" == domain ]]; then bind=0.0.0.0:80; site="$domain"; fi ;;
    *) echo 'Choose local, lan, domain or proxy'; exit 1 ;;
  esac
  tmp=$(mktemp deploy/.env.XXXXXX)
  trap 'rm -f "$tmp"' EXIT
  while IFS= read -r line; do
    key=${line%%=*}
    case "$key" in
      COMPOSE_PROJECT_NAME) project=$(openssl rand -hex 6); echo "$key=yb-$project" ;;
      APP_URL) echo "$key=$url" ;;
      CORE_URL) echo "$key=${url/http/ws}/ws" ;;
      CADDY_SITE) echo "$key=$site" ;;
      EDGE_BIND) echo "$key=$bind" ;;
      POSTGRES_PASSWORD|REDIS_PASSWORD|S3_SECRET_KEY|BETTER_AUTH_SECRET|OWNER_BOOTSTRAP_TOKEN)
        secret=$(openssl rand -hex 32)
        echo "$key=$secret" ;;
      *) printf '%s\n' "$line" ;;
    esac
  done < deploy/.env.example > "$tmp"
  ln "$tmp" deploy/.env
fi
if grep -qx 'EDGE_BIND=0.0.0.0:80' deploy/.env; then
  echo 'Public mode publishes ports 80 and 443. See docs/SECURITY.md.'
elif grep -q '^APP_URL=https://' deploy/.env; then
  echo 'Proxy required on this computer. For private access, restrict HTTPS to your LAN and leave router forwarding off. See docs/LAN.md.'
fi
[[ "${SETUP_CONFIG_ONLY:-0}" == 1 ]] && exit 0
./yapbuddy start
echo "Open $(sed -n 's/^APP_URL=//p' deploy/.env)/account"
if [[ -t 1 ]]; then sed -n 's/^OWNER_BOOTSTRAP_TOKEN=/Owner setup token /p' deploy/.env; fi
echo 'After creating your owner, run ./yapbuddy seal to remove the setup token.'

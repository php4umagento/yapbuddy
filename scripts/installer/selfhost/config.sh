#!/usr/bin/env bash

config=deploy/.env
lock_dir=deploy/.env.lock
pending_config=
pending_archive=
restart_storage=0

fail() { printf '%s\n' "$*" >&2; exit 1; }
bad_usage() { printf '%s\n' "$*" >&2; usage >&2; exit 2; }

lock_config() {
  mkdir "$lock_dir" 2>/dev/null ||
    fail 'Cannot lock deploy/.env. Check directory permissions and whether another YapBuddy command is running. Remove an abandoned deploy/.env.lock only after checking.'
  trap cleanup EXIT
  trap 'exit 1' HUP INT TERM
}

cleanup() {
  if [[ "$restart_storage" == 1 ]]; then
    compose start minio >/dev/null 2>&1 || printf 'Restart object storage with ./yapbuddy start.\n' >&2
  fi
  [[ -z "$pending_config" ]] || rm -f "$pending_config"
  [[ -z "$pending_archive" ]] || rm -rf "$pending_archive"
  rmdir "$lock_dir"
}

valid_host() {
  [[ ${#1} -le 253 && "$1" =~ ^([a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}$ ]]
}

# Read a literal assignment without executing dotenv. Managed fields have a
# deliberately small grammar so the values can be checked before invoking Compose.
config_value() {
  local source=$1 key=$2
  LC_ALL=C awk -v key="$key" '
    /^[[:space:]]*#/ { next }
    $0 ~ "^[[:space:]]*(export[[:space:]]+)?" key "([[:space:]]*[:=]|[[:space:]]*$)" {
      if (++seen > 1 || $0 !~ "^[[:space:]]*(export[[:space:]]+)?" key "[[:space:]]*[:=]") invalid = 1
      value = $0
      sub("^[[:space:]]*(export[[:space:]]+)?" key "[[:space:]]*[:=][[:space:]]*", "", value)
      if (value ~ /^"/ || value ~ /^\047/) {
        quote = substr(value, 1, 1)
        value = substr(value, 2)
        closing = index(value, quote)
        if (!closing || substr(value, closing + 1) !~ /^[[:space:]]*(#.*)?$/) invalid = 1
        value = substr(value, 1, closing - 1)
      } else {
        sub(/[[:space:]]+#.*$/, "", value)
        sub(/[[:space:]]+$/, "", value)
      }
      if (value ~ /[\$\\]/) invalid = 1
    }
    END {
      if (invalid) exit 1
      print value
    }
  ' "$source"
}

read_field() {
  config_value "$1" "$2" ||
    { printf 'Check the literal %s setting in deploy/.env. See docs/SELF_HOSTING.md.\n' "$2" >&2; return 1; }
}

reject_overrides() {
  local key
  for key in APP_URL CORE_URL EDGE_BIND CADDY_SITE COMPOSE_PROJECT_NAME POSTGRES_PASSWORD REDIS_PASSWORD \
    S3_SECRET_KEY BETTER_AUTH_SECRET OWNER_BOOTSTRAP_TOKEN DEPLOY_MODE ALLOW_DEV_LOGIN IMAGE_PREFIX VERSION \
    SELFHOST_INSTALL_MODE COMPOSE_FILE COMPOSE_ENV_FILES COMPOSE_PROFILES COMPOSE_DISABLE_ENV_FILE COMPOSE_REMOVE_ORPHANS; do
    if printenv "$key" >/dev/null; then
      fail "Unset the exported $key variable before running YapBuddy. Use deploy/.env for project settings."
    fi
  done
}

read_config() {
  local source=${1:-$config} key deployment dev_login marker secret port
  [[ -f "$source" && ! -L "$source" && -r "$source" ]] ||
    fail 'Expected a readable, regular deploy/.env. Run ./yapbuddy setup local for a fresh installation.'
  project=$(read_field "$source" COMPOSE_PROJECT_NAME) || exit 1
  [[ "$project" =~ ^[a-z0-9][a-z0-9_-]*$ ]] || fail 'Check COMPOSE_PROJECT_NAME in deploy/.env.'
  app_url=$(read_field "$source" APP_URL) || exit 1
  core_url=$(read_field "$source" CORE_URL) || exit 1
  edge_bind=$(read_field "$source" EDGE_BIND) || exit 1
  caddy_site=$(read_field "$source" CADDY_SITE) || exit 1
  deployment=$(read_field "$source" DEPLOY_MODE) || exit 1
  dev_login=$(read_field "$source" ALLOW_DEV_LOGIN) || exit 1
  marker=$(read_field "$source" SELFHOST_INSTALL_MODE) || exit 1
  image_prefix=$(read_field "$source" IMAGE_PREFIX) || exit 1
  bootstrap_token=$(read_field "$source" OWNER_BOOTSTRAP_TOKEN) || exit 1
  [[ "$deployment" == selfhosted && "$dev_login" == 0 ]] ||
    fail 'This configuration is outside the locked self-host profile. See docs/SELF_HOSTING.md.'
  for key in POSTGRES_PASSWORD REDIS_PASSWORD S3_SECRET_KEY BETTER_AUTH_SECRET; do
    secret=$(read_field "$source" "$key") || exit 1
    [[ -n "$secret" ]] || fail "Set $key in deploy/.env before starting."
  done
  for key in COMPOSE_FILE COMPOSE_ENV_FILES COMPOSE_PROFILES COMPOSE_DISABLE_ENV_FILE COMPOSE_REMOVE_ORPHANS; do
    secret=$(read_field "$source" "$key") || exit 1
    [[ -z "$secret" ]] || fail "Remove $key from deploy/.env before using this installer."
  done
  [[ "$core_url" == "${app_url/http/ws}/ws" ]] || fail 'APP_URL and CORE_URL disagree in deploy/.env.'
  current_host=
  port=${edge_bind##*:}
  loopback=0
  if [[ "$edge_bind" == "127.0.0.1:$port" && "$port" =~ ^[1-9][0-9]{0,4}$ ]] && ((port <= 65535)); then
    loopback=1
  fi
  if [[ "$loopback" == 1 && "$caddy_site" == :80 &&
    ( "$app_url" == "http://localhost:$port" || "$app_url" == "http://127.0.0.1:$port" ) ]]; then
    current_mode=local
  elif [[ "$app_url" == https://* ]] && valid_host "${app_url#https://}"; then
    current_host=${app_url#https://}
    if [[ "$edge_bind" == 0.0.0.0:80 && "$caddy_site" == "$current_host" ]]; then
      current_mode=domain
    elif [[ "$loopback" == 1 && "$caddy_site" == :80 ]]; then
      case "$marker" in
        lan|proxy) current_mode=$marker ;;
        *) current_mode=legacy-proxy ;;
      esac
    else
      fail 'Unfamiliar HTTPS binding in deploy/.env. See docs/SELF_HOSTING.md.'
    fi
  else
    fail 'Unfamiliar network settings in deploy/.env. See docs/SELF_HOSTING.md.'
  fi
}

write_config() {
  local mode=$1 host=$2 bind=127.0.0.1:8080 site=:80 url=http://localhost:8080 line key value
  if [[ "$mode" != local ]]; then url=https://$host; fi
  if [[ "$mode" == domain ]]; then bind=0.0.0.0:80; site=$host; fi
  pending_config=$(mktemp deploy/.env.XXXXXX)
  while IFS= read -r line || [[ -n "$line" ]]; do
    key=${line%%=*}
    case "$key" in
      COMPOSE_PROJECT_NAME) value=$(openssl rand -hex 6); value=yb-$value ;;
      APP_URL) value=$url ;;
      CORE_URL) value=${url/http/ws}/ws ;;
      CADDY_SITE) value=$site ;;
      EDGE_BIND) value=$bind ;;
      POSTGRES_PASSWORD|REDIS_PASSWORD|S3_SECRET_KEY|BETTER_AUTH_SECRET|OWNER_BOOTSTRAP_TOKEN)
        value=$(openssl rand -hex 32) ;;
      *) printf '%s\n' "$line"; continue ;;
    esac
    printf '%s=%s\n' "$key" "$value"
  done < deploy/.env.example > "$pending_config"
  if [[ "$mode" == lan || "$mode" == proxy ]]; then
    printf 'SELFHOST_INSTALL_MODE=%s\n' "$mode" >> "$pending_config"
  fi
  read_config "$pending_config"
}

install_config() {
  ln "$pending_config" "$config" || fail 'Could not create deploy/.env. The existing configuration was preserved.'
  rm -f "$pending_config"
  pending_config=
}

require_matching_setup() {
  local requested_mode=$1 requested_host=$2
  if [[ "$current_host" == "$requested_host" ]]; then
    if [[ "$current_mode" == "$requested_mode" ]]; then return 0; fi
    if [[ "$current_mode" == legacy-proxy && ( "$requested_mode" == lan || "$requested_mode" == proxy ) ]]; then
      return 0
    fi
  fi
  fail 'Existing configuration differs. Nothing started. See docs/SELF_HOSTING.md to switch safely.'
}

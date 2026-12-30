#!/usr/bin/env bash

usage() {
  cat <<'USAGE'
Usage: ./yapbuddy [wizard|COMMAND]

  Running without a command opens the wizard in a terminal.
  From a ZIP, run bash ./yapbuddy with the same arguments.

  setup local         Start on this computer, for browser use
  setup lan HOST      Use a private HTTPS proxy on this host
  setup domain HOST   Publish ports 80 and 443 with automatic public HTTPS
  setup proxy HOST    Use an existing HTTPS proxy on this host
  doctor              Check configuration, services, owner and health
  start               Start the saved project
  stop                Stop the project and keep its data
  restart             Stop and start the saved project
  status              Show the project's services and URL
  logs [-f] [SERVICE] Show recent service logs, -f to follow
  seal                Remove the bootstrap token after owner creation
  reset-password      Set a new owner password and revoke sessions
  backup              Save private configuration, database and file storage
  restore FILE        Restore a trusted backup into a fresh directory
  update              Back up and update the current installation
  flash [BOARD]       Write the firmware to a device on USB (flash --help)
  version             Show the installed version
  uninstall           Delete the containers and all data of this installation
  --help              Show these commands

Exit status: 0 success, 1 failed or cancelled operation, 2 usage or missing input.
USAGE
}

compose() {
  local files=(-f deploy/compose.yml)
  if [[ "$current_mode" == domain ]]; then files+=(-f deploy/compose.https.yml); fi
  docker compose --env-file "$config" -p "$project" "${files[@]}" "$@"
}

database() {
  compose exec -T postgres psql -v ON_ERROR_STOP=1 -U yapbuddy -d yapbuddy "$@"
}

compose_check() {
  local expected host=${edge_bind%:*} port=${edge_bind##*:}
  # Compose resolves environment interpolation and dotenv syntax independently.
  # Only compare the network settings, without printing the resolved environment.
  expected=$(printf '%s\n' "APP_URL=$app_url" "CORE_URL=$core_url" "CADDY_SITE=$caddy_site" "EDGE_BIND=$edge_bind" | LC_ALL=C sort)
  compose config -q >/dev/null 2>&1 ||
    { printf 'Compose rejected the configuration. Check deploy/.env and the Compose files.\n' >&2; return 1; }
  if ! compose config --environment 2>/dev/null |
    awk '/^(APP_URL|CORE_URL|CADDY_SITE|EDGE_BIND)=/' | LC_ALL=C sort |
    cmp -s - <(printf '%s\n' "$expected"); then
    printf 'The effective Compose network settings differ. Check dotenv syntax and exported variables.\n' >&2
    return 1
  fi
  expected="caddy,$host,$port,80,tcp"
  if [[ "$current_mode" == domain ]]; then expected+=$'\ncaddy,,443,443,tcp'; fi
  # Compose normalizes short port declarations to long form in its output.
  # Check every service so an additional listener also fails validation.
  if ! compose config 2>/dev/null | awk '
    function emit() {
      if (entry) print service "," host "," published "," target "," protocol
      entry=0
      host=published=target=protocol=""
    }
    /^[^[:space:]]/ {
      emit()
      in_services = ($0 == "services:")
      in_ports = 0
    }
    in_services && /^  [^ ]+:/ {
      emit()
      service = $1
      sub(/:$/, "", service)
      in_ports = 0
    }
    in_services && /^    [^ ]+:/ {
      emit()
      in_ports = ($0 == "    ports:")
      if ($1 == "network_mode:" && $2 == "host") print "host network"
    }
    in_ports && /^      - / {
      emit()
      entry = 1
      protocol = "tcp"
      sub(/^      - /, "        ")
    }
    in_ports && entry {
      gsub(/"/, "", $2)
      if ($1 == "host_ip:") host = $2
      if ($1 == "published:") published = $2
      if ($1 == "target:") target = $2
      if ($1 == "protocol:") protocol = $2
    }
    END { emit() }
  ' | LC_ALL=C sort | cmp -s - <(printf '%s\n' "$expected" | LC_ALL=C sort); then
    printf 'The rendered Compose port bindings differ from the saved mode. Check the Compose files.\n' >&2
    return 1
  fi
}

preflight() {
  until installer_preflight; do
    [[ "${interactive_preflight:-0}" == 1 ]] && installer_confirm 'Retry the Docker preflight?' || return 1
  done
}

deployment_summary() {
  printf 'App URL: %s\nDocker listener: %s\nProject data: Docker volumes for %s\n' "$app_url" "$edge_bind" "$project"
  case "$current_mode" in
    domain)
      printf 'Public mode also publishes TCP 443. Point public DNS here and allow TCP 80 and 443 for Caddy and certificate issuance. See docs/SECURITY.md.\n' ;;
    lan|proxy|legacy-proxy)
      printf 'Set up a trusted HTTPS proxy on this computer. Preserve the hostname and HTTPS scheme and forward /ws upgrades to http://%s.\n' "$edge_bind"
      if [[ "$current_mode" != proxy ]]; then
        printf 'For LAN access, use private DNS, restrict access to the LAN and leave router forwarding off. See docs/LAN.md.\n'
      fi ;;
  esac
}

start() {
  local options=(up -d --wait --wait-timeout 180) listeners=$edge_bind details log failed=0
  if [[ "$current_mode" == domain ]]; then listeners="$listeners and TCP 443"; fi
  if [[ -n "$image_prefix" ]]; then options+=(--no-build); else options+=(--build); fi
  printf 'Starting %s. The first image build or download may take a few minutes.\n' "$project"
  log=$(mktemp)
  compose "${options[@]}" 2>&1 | tee "$log" || failed=1
  details=$(cat "$log")
  rm -f "$log"
  if [[ "$failed" == 1 ]]; then
    case "$details" in
      *'address already in use'*|*'port is already allocated'*) printf 'A required listener is already in use.\n' >&2 ;;
      *'no space left on device'*) printf 'Docker ran out of storage space.\n' >&2 ;;
      *'pull access denied'*|*'unauthorized:'*) printf 'Docker could not access a required image. Check registry access.\n' >&2 ;;
      *'unhealthy'*|*'did not become healthy'*) printf 'One or more services failed their Docker health check.\n' >&2 ;;
      *'failed to solve'*) printf 'Docker reported an image build failure. Check Docker storage and registry connectivity.\n' >&2 ;;
    esac
    printf 'Startup did not complete. Check ports at %s and run ./yapbuddy doctor or ./yapbuddy logs.\n' \
      "$listeners" >&2
    return 1
  fi
}

# Prints listening addresses in lsof -Fn form.
listeners_on() {
  if command -v lsof >/dev/null; then
    lsof -nP -iTCP:"$1" -sTCP:LISTEN -Fn 2>/dev/null
  else
    ss -H -ltn "sport = :$1" | awk '{ print "n" $4 }'
  fi
}

check_listeners() {
  local port host=${edge_bind%:*} ports=("${edge_bind##*:}") target bound
  if ! command -v lsof >/dev/null && ! command -v ss >/dev/null; then
    printf 'Skipping the port check: neither lsof nor ss is installed.\n' >&2
    return 0
  fi
  if [[ "$current_mode" == domain ]]; then ports+=(443); fi
  for port in "${ports[@]}"; do
    if ! listeners_on "$port" |
      awk -v host="$host" -v port="$port" '
        /^n/ && (host == "0.0.0.0" || $0 == "n*:" port || $0 == "n[::]:" port || $0 == "n" host ":" port) { found=1 }
        END { exit !found }
      '; then
      continue
    fi
    target=80
    if [[ "$port" == 443 && "$current_mode" == domain ]]; then target=443; fi
    bound=
    if [[ -f "$config" ]]; then bound=$(compose port caddy "$target" 2>/dev/null || true); fi
    if [[ "$bound" == "$host:$port" ]]; then continue; fi
    printf 'TCP port %s already has a listener. Free the port or stop the conflicting project, then retry.\n' "$port" >&2
    return 1
  done
}

status() {
  printf 'Project: %s\nURL: %s\n' "$project" "$app_url"
  compose ps -a || { printf 'Run ./yapbuddy doctor to check this project.\n' >&2; return 1; }
}

route_healthy() {
  curl --silent --fail --connect-timeout 3 --max-time 5 --output /dev/null "$app_url/healthz"
}

owner_count() {
  database -Atc "SELECT count(*) FROM accounts WHERE role='admin'" 2>/dev/null
}

doctor() {
  local running service owners
  installer_disk_warning
  status
  running=$(compose ps --status running --services 2>/dev/null) || return 1
  if [[ -z "$running" ]]; then
    printf 'Stopped. Run ./yapbuddy start.\n'
    return 0
  fi
  for service in caddy web core postgres redis minio; do
    if ! printf '%s\n' "$running" | grep -Fxq "$service"; then
      printf 'Unhealthy: %s is not running. Run ./yapbuddy start, then ./yapbuddy logs %s.\n' "$service" "$service" >&2
      return 1
    fi
  done
  if ! compose exec -T core wget -qO /dev/null http://127.0.0.1:8081/internal/storage-health 2>/dev/null ||
    ! compose exec -T web wget -qO /dev/null http://127.0.0.1:3000/api/health 2>/dev/null; then
    printf 'Unhealthy: Core, Web or storage check failed. Run ./yapbuddy logs.\n' >&2
    return 1
  fi
  if ! route_healthy; then
    printf 'Unhealthy: the app URL did not pass the health check. Check the listener, DNS and trusted HTTPS settings.\n' >&2
    return 1
  fi
  if ! installer_websocket_ok "$app_url/ws"; then
    printf 'Unhealthy: %s/ws did not upgrade to a WebSocket. Devices cannot connect until your proxy forwards upgrades.\n' "$app_url" >&2
    return 1
  fi
  owners=$(owner_count) || { printf 'Could not check the owner account. Run ./yapbuddy logs postgres.\n' >&2; return 1; }
  if [[ "$owners" == 0 && -n "$bootstrap_token" ]]; then
    printf 'Awaiting owner. Run ./yapbuddy in a private terminal and resume setup.\n'
  elif [[ "$owners" == 0 ]]; then
    printf 'Unhealthy: no owner account or bootstrap token. See docs/SELF_HOSTING.md.\n' >&2
    return 1
  elif [[ -n "$bootstrap_token" ]]; then
    printf 'Owner exists. Run ./yapbuddy seal to remove the setup token.\n'
  else
    printf 'Ready. Manage voice providers at %s/server.\n' "$app_url"
  fi
}

seal() {
  [[ "$(owner_count)" == 1 ]] || fail 'Exactly one owner account is required before sealing. Open /account to create yours.'
  if [[ -z "$bootstrap_token" ]]; then
    printf 'The setup token is already absent.\n'
    return 0
  fi
  pending_config=$(mktemp deploy/.env.XXXXXX)
  sed -E '/^[[:space:]]*(export[[:space:]]+)?OWNER_BOOTSTRAP_TOKEN[[:space:]]*[:=]/d' "$config" > "$pending_config"
  mv "$pending_config" "$config"
  pending_config=
  bootstrap_token=
  if ! compose up -d --wait --wait-timeout 180 core >/dev/null 2>&1; then
    printf 'The setup token was removed from deploy/.env. Run ./yapbuddy start to apply the change to Core.\n' >&2
    return 1
  fi
  printf 'Owner setup is sealed.\n'
}

next_steps() {
  printf 'Configure voice providers at %s/server, then allow microphone access at %s/talk.\n' "$app_url" "$app_url"
  printf 'Cloud provider tests can incur charges. See docs/SELF_HOSTING.md for local providers and docs/DAY1_STICK.md for HTTPS device pairing.\n'
}

onboarding() {
  local prompt_for_seal=$1 owners
  owners=$(owner_count) || fail 'Could not check the owner account. Run ./yapbuddy doctor.'
  if ! route_healthy; then
    printf 'The app URL is not yet reachable. Check DNS, proxy and HTTPS as applicable, then run ./yapbuddy doctor.\n' >&2
  fi
  if [[ "$owners" == 0 ]]; then
    printf 'Open %s/account to create the owner.\n' "$app_url"
    if [[ "$current_mode" == local && -n "${SSH_CONNECTION:-}" ]]; then
      printf 'This URL is local to the server. Forward port %s over SSH to use a browser on your computer.\n' "${edge_bind##*:}"
    fi
    if [[ -z "$bootstrap_token" ]]; then
      fail 'No bootstrap token was found. See docs/SELF_HOSTING.md.'
    elif [[ -t 0 && -t 1 ]]; then
      printf 'Owner setup token: %s\n' "$bootstrap_token"
    else
      printf 'Run ./yapbuddy in a private terminal to show the setup token.\n'
    fi
    printf 'After creating the owner, run ./yapbuddy seal.\n'
    [[ "$prompt_for_seal" == 1 ]] || return 0
    if ! installer_confirm 'Have you created the owner in /account?'; then
      printf 'Resume later with ./yapbuddy.\n'
      return 0
    fi
    if [[ "$(owner_count)" != 1 ]]; then
      printf 'An owner account has not been verified. Resume with ./yapbuddy when ready.\n'
      return 0
    fi
  fi
  if [[ -n "$bootstrap_token" ]]; then
    if [[ "$prompt_for_seal" == 1 ]] && installer_confirm 'Seal setup and remove the bootstrap token now?'; then
      seal
      doctor
    else
      printf 'Your owner exists. Run ./yapbuddy seal to remove the setup token.\n'
    fi
  fi
  next_steps
}

choose_mode() {
  local choice
  choice=$(installer_choose 'How will you connect to YapBuddy?' 'This computer (browser only)' \
    'Public domain (automatic HTTPS)' 'Private LAN (your HTTPS proxy)' 'Existing HTTPS proxy') || return 1
  case "$choice" in
    'This computer (browser only)') requested_mode=local ;;
    'Public domain (automatic HTTPS)') requested_mode=domain ;;
    'Private LAN (your HTTPS proxy)') requested_mode=lan ;;
    'Existing HTTPS proxy') requested_mode=proxy ;;
    *) return 1 ;;
  esac
}

choose_legacy_proxy() {
  local choice
  choice=$(installer_choose 'Which proxy serves this existing HTTPS installation?' 'Private LAN' 'Existing HTTPS proxy') || return 1
  case "$choice" in
    'Private LAN') requested_mode=lan ;;
    'Existing HTTPS proxy') requested_mode=proxy ;;
    *) return 1 ;;
  esac
}

setup_selfhost() {
  local caller=$1 requested_mode=${2:-} requested_host=${3:-} configuring=1
  [[ $# -le 3 ]] || bad_usage 'Too many setup arguments.'
  printf 'Self-hosted YapBuddy is provided AS IS, without warranty, to the extent permitted by law. Read DISCLAIMER.md and LICENSE before use.\n'
  reject_overrides
  lock_config
  if [[ -e "$config" || -L "$config" ]]; then
    read_config
    configuring=0
  fi
  if [[ -z "$requested_mode" ]]; then
    if [[ "$configuring" == 0 ]]; then
      requested_host=$current_host
      if [[ "$current_mode" == legacy-proxy ]]; then
        if [[ -t 0 ]]; then choose_legacy_proxy; else bad_usage 'Specify setup lan HOST or setup proxy HOST for this legacy HTTPS installation.'; fi
      else
        requested_mode=$current_mode
      fi
    elif [[ "$caller" == legacy ]]; then
      printf '1. This computer\n2. Public domain\n3. Private LAN\n4. Existing HTTPS proxy\n' >&2
      IFS= read -r -p 'Choose [1] ' requested_mode || bad_usage 'Select a setup mode.'
      requested_mode=${requested_mode:-1}
    elif [[ "$caller" == wizard ]]; then
      choose_mode
    else
      bad_usage 'Specify a setup mode.'
    fi
  fi
  case "$requested_mode" in
    1|local)
      requested_mode=local
      [[ -z "$requested_host" ]] || bad_usage 'Local mode takes no hostname.' ;;
    2|domain) requested_mode=domain ;;
    3|lan) requested_mode=lan ;;
    4|proxy) requested_mode=proxy ;;
    *) bad_usage 'Choose local, lan, domain or proxy.' ;;
  esac
  if [[ "$requested_mode" != local ]]; then
    if [[ -z "$requested_host" && "$caller" == legacy && "$configuring" == 0 ]]; then
      requested_host=$current_host
    elif [[ -z "$requested_host" && "$caller" != direct && -t 0 ]]; then
      IFS= read -r -p 'DNS name (without https:// or a path) ' requested_host || return 1
    elif [[ -z "$requested_host" && "$caller" == legacy && -z "${2:-}" ]]; then
      IFS= read -r requested_host || bad_usage 'Provide a hostname.'
    fi
    valid_host "$requested_host" || bad_usage 'Provide a valid DNS hostname without a scheme, port or path.'
  fi

  if [[ "$configuring" == 1 ]]; then
    command -v openssl >/dev/null || fail 'OpenSSL is required to generate configuration.'
    write_config "$requested_mode" "$requested_host"
  else
    require_matching_setup "$requested_mode" "$requested_host"
    current_mode=$requested_mode
  fi
  deployment_summary
  if [[ "$caller" == wizard ]]; then
    if [[ "$requested_mode" == domain ]]; then
      installer_confirm 'Publish ports 80 and 443 to the public internet?' || return 1
    elif [[ "$configuring" == 1 ]]; then
      installer_confirm 'Apply these settings and start YapBuddy?' || return 1
    fi
  fi
  if [[ "${SETUP_CONFIG_ONLY:-0}" != 1 ]]; then
    preflight
    check_listeners
  fi
  if [[ "$configuring" == 1 ]]; then install_config; fi
  [[ "${SETUP_CONFIG_ONLY:-0}" != 1 ]] || return 0
  if ! compose_check; then
    if [[ "$configuring" == 1 ]]; then rm -f "$config"; fi
    return 1
  fi
  start
  if [[ "$caller" == wizard ]]; then onboarding 1; else onboarding 0; fi
}

wizard() {
  local choice
  [[ -t 0 && -t 1 ]] || bad_usage 'The wizard needs a terminal. Use an explicit command for automation.'
  interactive_preflight=1
  if [[ ! -e "$config" && ! -L "$config" ]]; then
    setup_selfhost wizard
    return
  fi
  read_config
  local items=('Start or resume' 'Doctor' 'Status' 'Recent logs' 'Restart' 'Stop' 'Flash a device' 'Back up' 'Update' 'Reset owner password')
  [[ -z "$bootstrap_token" ]] || items+=('Seal setup')
  items+=('Uninstall')
  choice=$(installer_choose "YapBuddy at $app_url" "${items[@]}") || return 1
  case "$choice" in
    'Start or resume') setup_selfhost wizard ;;
    'Doctor') selfhost_main doctor ;;
    'Status') selfhost_main status ;;
    'Recent logs') selfhost_main logs ;;
    'Restart') selfhost_main restart ;;
    'Stop') selfhost_main stop ;;
    'Flash a device') selfhost_main flash ;;
    'Back up') selfhost_main backup ;;
    'Update') selfhost_main update ;;
    'Reset owner password') selfhost_main reset-password ;;
    'Seal setup') selfhost_main seal ;;
    'Uninstall') selfhost_main uninstall ;;
    *) return 1 ;;
  esac
}

backup() {
  local out
  mkdir -p backups
  pending_archive=$(mktemp -d backups/.pending.XXXXXXXX)
  cp "$config" "$pending_archive/config"
  compose exec -T postgres pg_dump -Fc -U yapbuddy yapbuddy > "$pending_archive/database.dump"
  restart_storage=1
  compose stop minio
  compose run --rm --no-deps -T archive tar cf - -C /data . > "$pending_archive/objects.tar"
  compose start minio
  restart_storage=0
  out="backups/$(date -u +%Y%m%dT%H%M%SZ)-${pending_archive##*.}.tar.gz"
  tar czf "$pending_archive/backup.tar.gz" -C "$pending_archive" config database.dump objects.tar
  tar tzf "$pending_archive/backup.tar.gz" >/dev/null
  mv "$pending_archive/backup.tar.gz" "$out"
  rm -rf "$pending_archive"
  pending_archive=
  printf 'Private backup (contains credentials): %s\n' "$out"
}

restore() {
  local archive=$1 file new_project
  [[ ! -e "$config" && ! -L "$config" && -f "$archive" ]] ||
    fail 'Use a fresh checkout and a trusted backup file.'
  pending_archive=$(mktemp -d)
  for file in config database.dump objects.tar; do
    tar xOzf "$archive" "$file" > "$pending_archive/$file"
  done
  read_config "$pending_archive/config"
  new_project=$(openssl rand -hex 6)
  pending_config=$(mktemp deploy/.env.XXXXXX)
  sed -E "s/^[[:space:]]*(export[[:space:]]+)?COMPOSE_PROJECT_NAME[[:space:]]*[:=].*/COMPOSE_PROJECT_NAME=yb-$new_project/" \
    "$pending_archive/config" > "$pending_config"
  read_config "$pending_config"
  check_listeners
  install_config
  if ! compose_check; then
    rm -f "$config"
    return 1
  fi
  compose up -d --wait --wait-timeout 180 postgres
  compose exec -T postgres pg_restore --single-transaction --no-owner -U yapbuddy -d yapbuddy < "$pending_archive/database.dump"
  compose run --rm --no-deps -T archive tar xf - -C /data < "$pending_archive/objects.tar"
  start
}

reset_password() {
  local pass confirm
  read -rsp 'New owner password (8–128 characters) ' pass
  printf '\n'
  read -rsp 'Repeat password ' confirm
  printf '\n'
  [[ "$pass" == "$confirm" ]] || fail 'Passwords differ.'
  printf '%s' "$pass" | compose exec -T core node --input-type=module -e '
    import postgres from "postgres";
    import { hashPassword } from "better-auth/crypto";
    import { readFileSync } from "node:fs";
    const password = readFileSync(0, "utf8");
    if (password.length < 8 || password.length > 128) throw Error("Invalid length");
    const hash = await hashPassword(password);
    const sql = postgres(process.env.DATABASE_URL);
    try {
      await sql.begin(async tx => {
        const owners = await tx`SELECT u.id FROM auth_user u JOIN accounts a ON a.email=u.email WHERE a.role=\x27admin\x27`;
        if (owners.length !== 1) throw Error("Exactly one owner required");
        const id = owners[0].id;
        const result = await tx`UPDATE auth_account SET password=${hash} WHERE user_id=${id} AND provider_id=\x27credential\x27`;
        if (result.count !== 1) throw Error("Missing owner credential");
        await tx`DELETE FROM auth_session WHERE user_id=${id}`;
        await tx`DELETE FROM auth_verification`;
      });
    } finally { await sql.end(); }'
  compose restart core
  compose up -d --wait --wait-timeout 180 core
}

update() {
  if [[ -z "$image_prefix" ]]; then
    if [[ ! -e .git ]] || ! command -v git >/dev/null; then
      fail 'ZIP installs use backup and restore into a newly extracted version. See docs/SELF_HOSTING.md.'
    fi
  fi
  backup
  if [[ -z "$image_prefix" ]]; then
    git pull --ff-only
  else
    compose pull
  fi
  compose_check
  start
  doctor
}

uninstall() {
  local answer kept
  printf 'This permanently deletes the containers and ALL data of project %s: accounts, memories and files.\n' "$project"
  printf 'Run ./yapbuddy backup first if you may want them back.\n'
  read -r -p "Type $project to delete it: " answer || return 1
  [[ "$answer" == "$project" ]] || fail 'Cancelled. Nothing was deleted.'
  compose down --volumes || fail 'Uninstall did not complete. Run ./yapbuddy status.'
  mkdir -p backups
  kept="backups/config-$(date -u +%Y%m%dT%H%M%SZ).env"
  mv "$config" "$kept"
  printf 'Deleted. The old configuration (contains credentials) is at %s. Docker images and backups remain.\n' "$kept"
}

selfhost_main() {
  local command=${1:-wizard}
  (($# == 0)) || shift
  case "$command" in
    help|--help|-h) usage; return ;;
    version) installer_version "$PWD"; return ;;
    flash) flash_main "$PWD" "$@"; return ;;
    wizard)
      [[ $# == 0 ]] || bad_usage 'The wizard takes no arguments.'
      wizard
      return ;;
    setup)
      [[ $# -gt 0 ]] || bad_usage 'Specify a setup mode.'
      setup_selfhost direct "$@"
      return ;;
    legacy-setup) setup_selfhost legacy "$@"; return ;;
    restore)
      [[ $# == 1 ]] || bad_usage 'Provide one backup archive.'
      reject_overrides
      lock_config
      preflight
      restore "$1"
      return ;;
    logs)
      local follow=()
      if [[ "${1:-}" == -f ]]; then follow=(-f); shift; fi
      [[ $# -le 1 ]] || bad_usage 'Provide at most one service.'
      if [[ $# == 1 ]]; then
        case "$1" in caddy|web|core|postgres|redis|minio) ;; *) bad_usage 'Unknown service.' ;; esac
      fi ;;
    uninstall)
      [[ $# == 0 ]] || bad_usage 'uninstall takes no arguments.'
      [[ -t 0 && -t 1 ]] || bad_usage 'Uninstall deletes data, so it only runs in a terminal.' ;;
    start|stop|restart|status|doctor|seal|reset-password|backup|update)
      [[ $# == 0 ]] || bad_usage "$command takes no arguments." ;;
    *) bad_usage "Unknown command: $command" ;;
  esac
  # First, so the server result stays at the end.
  [[ "$command" != doctor ]] || flash_doctor "$PWD"
  reject_overrides
  if [[ "$command" == doctor && ! -e "$config" && ! -L "$config" ]]; then
    printf 'Unconfigured. Run ./yapbuddy setup local or open the wizard.\n'
    preflight
    return
  fi
  case "$command" in doctor|status|logs) ;; *) lock_config ;; esac
  read_config
  preflight
  compose_check
  case "$command" in
    start) deployment_summary; check_listeners; start; printf 'Open %s/account\n' "$app_url" ;;
    stop) compose stop || fail 'Stop did not complete. Run ./yapbuddy doctor.' ;;
    restart)
      check_listeners
      compose restart || fail 'Restart did not complete. Run ./yapbuddy doctor.'
      start
      printf 'Open %s/account\n' "$app_url" ;;
    status) status ;;
    doctor) doctor ;;
    logs) compose logs --tail 100 ${follow[@]+"${follow[@]}"} "$@" ;;
    uninstall) uninstall ;;
    seal) seal; doctor ;;
    reset-password) reset_password ;;
    backup) backup ;;
    update) update ;;
  esac
}

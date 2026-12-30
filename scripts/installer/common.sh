#!/usr/bin/env bash
# shellcheck shell=bash
# Shared by the private CLI and the exported self-host CLI.

installer_preflight() {
  local dependency platform
  platform=$(uname -s)
  for dependency in curl openssl docker; do
    if ! command -v "$dependency" >/dev/null 2>&1; then
      printf 'Missing prerequisite: %s\n' "$dependency" >&2
      if [[ "$dependency" == docker ]]; then
        case "$platform" in
          Darwin) echo 'Install and start Docker Desktop for your Mac: https://docs.docker.com/desktop/setup/install/mac-install/' >&2 ;;
          Linux) echo 'On Ubuntu, install Docker Engine and the Compose plugin: https://docs.docker.com/engine/install/ubuntu/' >&2 ;;
          *) echo 'Install and start Docker with Compose v2.' >&2 ;;
        esac
      fi
      return 1
    fi
  done
  if ! docker compose up --help 2>/dev/null | grep -F -- '--wait-timeout' >/dev/null; then
    echo 'Docker Compose v2 with --wait-timeout support is required. Update Docker Desktop or the Compose plugin.' >&2
    return 1
  fi
  local endpoint
  endpoint=${DOCKER_HOST:-}
  if [[ -z "$endpoint" || -n "${DOCKER_CONTEXT:-}" ]]; then
    endpoint=$(docker context inspect --format '{{.Endpoints.docker.Host}}' 2>/dev/null) || {
      echo 'Could not determine the active Docker endpoint. Check docker context ls.' >&2
      return 1
    }
  fi
  case "$endpoint" in
    unix://*) ;;
    *)
      echo 'This setup expects a local Docker socket. Select a local Docker context and retry.' >&2
      return 1 ;;
  esac
  if ! docker info >/dev/null 2>&1; then
    case "$platform" in
      Darwin) echo 'Docker is installed but unavailable. Start Docker Desktop or your local Docker engine and retry.' >&2 ;;
      *) echo 'Docker is installed but unavailable. Check that the Docker service is running and your user can access it.' >&2 ;;
    esac
    return 1
  fi
}

installer_choose() {
  local prompt="$1" choice index option
  shift
  [[ "$#" -gt 0 && -t 0 ]] || return 1
  if [[ -t 2 && -n "${TERM:-}" && "${TERM:-}" != dumb && -z "${NO_COLOR+x}" ]] && command -v gum >/dev/null 2>&1; then
    gum choose --header "$prompt" -- "$@"
    return
  fi
  printf '%s\n' "$prompt" >&2
  index=1
  for choice; do
    printf '  %s. %s\n' "$index" "$choice" >&2
    index=$((index + 1))
  done
  while IFS= read -r -p 'Choose a number (Enter to cancel) ' choice; do
    [[ -n "$choice" ]] || return 1
    index=1
    for option in "$@"; do
      if [[ "$choice" == "$index" ]]; then
        printf '%s\n' "$option"
        return
      fi
      index=$((index + 1))
    done
    echo 'Choose one of the listed numbers.' >&2
  done
  return 1
}

installer_confirm() {
  local prompt="$1" answer
  [[ -t 0 ]] || return 1
  if [[ -t 2 && -n "${TERM:-}" && "${TERM:-}" != dumb && -z "${NO_COLOR+x}" ]] && command -v gum >/dev/null 2>&1; then
    gum confirm --default=false -- "$prompt"
    return
  fi
  IFS= read -r -p "$prompt [y/N] " answer || return 1
  [[ "$answer" == y || "$answer" == Y || "$answer" == yes || "$answer" == YES ]]
}

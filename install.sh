#!/usr/bin/env bash
#
# Mirage-BitChord installer (macOS / Linux / Git Bash)
# Copies the theme, extension and custom app into Spicetify and applies them.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
NO_APPLY=0

usage() {
  cat <<'USAGE'
Usage: ./install.sh [--no-apply] [--data <spicetify-data-dir>]

  --no-apply   Copy and configure only, skip `spicetify apply`.
  --data DIR   Override the Spicetify data directory.
  -h, --help   Show this help.
USAGE
}

DATA_OVERRIDE=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --no-apply)
      NO_APPLY=1
      shift
      ;;
    --data)
      DATA_OVERRIDE="${2:-}"
      if [[ -z "$DATA_OVERRIDE" ]]; then
        echo "error: --data needs a path" >&2
        exit 1
      fi
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "error: unknown argument $1" >&2
      usage
      exit 1
      ;;
  esac
done

step() { printf '  -> %s\n' "$1"; }
ok()   { printf '  ok %s\n' "$1"; }

if ! command -v spicetify >/dev/null 2>&1; then
  echo "error: spicetify was not found on PATH." >&2
  echo "Install the CLI first: https://spicetify.app/docs/getting-started" >&2
  exit 1
fi

resolve_data() {
  if [[ -n "$DATA_OVERRIDE" ]]; then
    if [[ ! -d "$DATA_OVERRIDE" ]]; then
      echo "error: data directory does not exist: $DATA_OVERRIDE" >&2
      exit 1
    fi
    printf '%s\n' "$DATA_OVERRIDE"
    return
  fi

  if [[ -n "${SPICETIFY_DATA:-}" && -d "${SPICETIFY_DATA}" ]]; then
    printf '%s\n' "$SPICETIFY_DATA"
    return
  fi

  local config_path
  config_path="$(spicetify -c 2>/dev/null | head -n 1 || true)"
  if [[ -n "$config_path" && -f "$config_path" ]]; then
    dirname "$config_path"
    return
  fi

  local candidate
  for candidate in \
    "$HOME/.config/spicetify" \
    "$HOME/Library/Application Support/spicetify" \
    "$HOME/.spicetify"; do
    if [[ -d "$candidate" ]]; then
      printf '%s\n' "$candidate"
      return
    fi
  done

  echo "error: could not locate the Spicetify data directory. Use --data <dir>." >&2
  exit 1
}

install_dir() {
  local src="$1"
  local dest="$2"
  [[ -d "$src" ]] || { echo "error: missing source directory $src" >&2; exit 1; }
  rm -rf "$dest"
  mkdir -p "$(dirname "$dest")"
  cp -R "$src" "$dest"
}

install_file() {
  local src="$1"
  local dest="$2"
  [[ -f "$src" ]] || { echo "error: missing source file $src" >&2; exit 1; }
  mkdir -p "$(dirname "$dest")"
  cp "$src" "$dest"
}

add_list_entry() {
  local key="$1"
  local entry="$2"
  local current
  # Read the ini directly: `spicetify config <key>` prints a decorated list,
  # and splitting that output wrote quotes back into the config file.
  current="$(grep -E "^[[:space:]]*${key}[[:space:]]*=" "$DATA/config-xpui.ini" 2>/dev/null | head -n 1 | sed -E "s/^[^=]*=[[:space:]]*//" | tr -d '\r\"')"

  if [[ -n "$current" ]]; then
    if printf '%s' "$current" | tr '|' '\n' | grep -qx "$entry"; then
      ok "$key already contains $entry"
      return
    fi
    spicetify config "$key" "$current|$entry"
    ok "$key -> $current|$entry"
  else
    spicetify config "$key" "$entry"
    ok "$key -> $entry"
  fi
}

DATA="$(resolve_data)"

echo
echo "Mirage-BitChord installer"
echo "-------------------------"
step "Spicetify data: $DATA"

install_dir  "$ROOT/Themes/Mirage-BitChord"      "$DATA/Themes/Mirage-BitChord"
ok "theme installed"

install_file "$ROOT/Extensions/mirage-dj.js"     "$DATA/Extensions/mirage-dj.js"
ok "extension installed"

install_dir  "$ROOT/CustomApps/mirage-lyrics"    "$DATA/CustomApps/mirage-lyrics"
ok "custom app installed"

spicetify config current_theme "Mirage-BitChord"
spicetify config color_scheme "Base"
ok "theme selected"

spicetify config inject_css 1
spicetify config replace_colors 1 || true
spicetify config overwrite_config 1 || true
ok "css injection enabled"

add_list_entry "extensions" "mirage-dj.js"
add_list_entry "custom_apps" "mirage-lyrics"

if [[ "$NO_APPLY" -eq 1 ]]; then
  echo
  echo "Skipped apply (--no-apply). Run: spicetify apply"
  exit 0
fi

step "applying"
if ! spicetify apply; then
  echo "  apply failed, running a backup first"
  spicetify backup
  spicetify apply
fi

echo
echo "Done."
echo "  theme     : Mirage-BitChord / Base"
echo "  extension : mirage-dj.js  (Ctrl+J)"
echo "  app       : mirage-lyrics"
echo "  restart Spotify if the changes do not appear."
echo

#!/bin/bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SPICETIFY_DATA_DIR=""

# Try to find Spicetify data directory
if command -v spicetify &> /dev/null; then
    CONFIG_PATH=$(spicetify -c 2>/dev/null || echo "")
    if [ -n "$CONFIG_PATH" ]; then
        SPICETIFY_DATA_DIR=$(dirname "$CONFIG_PATH")
    fi
fi

# Fallback to standard location
if [ -z "$SPICETIFY_DATA_DIR" ] && [ -n "$XDG_DATA_HOME" ]; then
    SPICETIFY_DATA_DIR="$XDG_DATA_HOME/spicetify"
elif [ -z "$SPICETIFY_DATA_DIR" ] && [ -n "$HOME" ]; then
    SPICETIFY_DATA_DIR="$HOME/.config/spicetify"
elif [ -z "$SPICETIFY_DATA_DIR" ] && [ -n "$APPDATA" ]; then
    SPICETIFY_DATA_DIR="$(echo "$APPDATA" | sed 's/\\/\\/g')/spicetify"
fi

if [ -z "$SPICETIFY_DATA_DIR" ]; then
    echo "Error: Could not locate Spicetify data directory."
    echo "Please pass the path using --data argument."
    exit 1
fi

# Normalize path
SPICETIFY_DATA_DIR=$(echo "$SPICETIFY_DATA_DIR" | sed 's/\\/\\/g')

echo "Mirage-BitChord installer"
echo "========================="
echo "Spicetify data: $SPICETIFY_DATA_DIR"

# Create backup of existing data if it exists
if [ -d "$SPICETIFY_DATA_DIR" ]; then
    BACKUP_DIR="${SPICETIFY_DATA_DIR}.backup.$(date +%s)"
    echo "Creating backup at $BACKUP_DIR"
    cp -r "$SPICETIFY_DATA_DIR" "$BACKUP_DIR" || true
fi

# Install theme
theme_source="${SCRIPT_DIR}/Themes/Mirage-BitChord"
theme_dest="${SPICETIFY_DATA_DIR}/Themes/Mirage-BitChord"
echo "-> Installing theme"
if [ -d "$theme_source" ]; then
    rm -rf "$theme_dest" 2>/dev/null || true
    cp -r "$theme_source" "$theme_dest"
    echo "ok theme installed"
else
    echo "Error: Missing theme source: $theme_source"
    exit 1
fi

# Install extension
extension_source="${SCRIPT_DIR}/Extensions/mirage-dj.js"
extension_dest="${SPICETIFY_DATA_DIR}/Extensions/mirage-dj.js"
echo "-> Installing extension"
if [ -f "$extension_source" ]; then
    mkdir -p "$(dirname "$extension_dest")" 2>/dev/null || true
    cp -f "$extension_source" "$extension_dest"
    echo "ok extension installed"
else
    echo "Error: Missing extension source: $extension_source"
    exit 1
fi

# Install custom app
app_source="${SCRIPT_DIR}/CustomApps/mirage-lyrics"
app_dest="${SPICETIFY_DATA_DIR}/CustomApps/mirage-lyrics"
echo "-> Installing custom app"
if [ -d "$app_source" ]; then
    rm -rf "$app_dest" 2>/dev/null || true
    cp -r "$app_source" "$app_dest"
    echo "ok custom app installed"
else
    echo "Error: Missing custom app source: $app_source"
    exit 1
fi

# Configure Spicetify
echo "-> Configuring theme and apps"
spicetify config current_theme "Mirage-BitChord"
spicetify config color_scheme "Base"
spicetify config inject_css "1"
spicetify config replace_colors "1" || true
spicetify config overwrite_config "1" || true

echo "ok theme selected"
echo "ok css injection enabled"

# Add to config lists
spicetify config extensions mirage-dj.js
spicetify config custom_apps mirage-lyrics

echo ""
echo "Done."
echo "  theme     : Mirage-BitChord / Base"
echo "  extension : mirage-dj.js  (Ctrl+J)"
echo "  app       : mirage-lyrics"
echo "  restart Spotify if the changes do not appear."
echo ""
#!/bin/sh
# Usage: scripts/sync.sh — copies the mod into the Herdr app's mods folder.
# The app does not reload a symlinked mod folder when its files change, so copy instead.
set -eu
here=$(cd "$(dirname "$0")/.." && pwd)
dest="${HERDR_APP_HOME:-$HOME/.config/herdr-app}/mods/qa-checklist"
mkdir -p "$dest"
rsync -a --checksum --exclude '*.d.ts' --exclude 'jsconfig.json' "$here/mods/qa-checklist/" "$dest/"
echo "synced to $dest"

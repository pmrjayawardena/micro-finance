#!/bin/bash
# Double-click to run the app on this Mac with demo data.
cd "$(dirname "$0")" || exit 1
export NEXT_TELEMETRY_DISABLED=1
[ -s "$HOME/.nvm/nvm.sh" ] && . "$HOME/.nvm/nvm.sh"
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin:$HOME/.homebrew/bin"
if ! command -v node >/dev/null; then echo "Node.js is not installed. Get the LTS version from https://nodejs.org and double-click this file again."; read -r -p "Press Enter to close."; exit 1; fi
if ! node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>20||(a===20&&b>=9)?0:1)'; then echo "Node.js $(node -v) is too old. Version 20.9 or later is needed."; read -r -p "Press Enter to close."; exit 1; fi
# Already running? Just show it. Starting twice at once would replace files under the running copy.
if curl -sf -m 3 http://127.0.0.1:4000/api/health >/dev/null; then echo "Already running at http://localhost:3000"; open http://localhost:3000 2>/dev/null; exit 0; fi
LOCK="${TMPDIR:-/tmp}/micro-finance-v2.lock"
if [ -f "$LOCK" ] && kill -0 "$(cat "$LOCK")" 2>/dev/null; then echo "Already starting in another window. Give it a minute."; exit 0; fi
echo $$ > "$LOCK"; trap 'rm -f "$LOCK"' EXIT
# Documents may sync to iCloud. Keep the database out of it, and tell iCloud to skip files that can be rebuilt.
export DATA_DIR="${DATA_DIR:-$HOME/Library/Application Support/micro-finance-v2/pg}"
no_sync() { local d; for d in node_modules apps/api/node_modules apps/web/node_modules apps/api/dist apps/web/.next; do mkdir -p "$d"; xattr -w 'com.apple.fileprovider.ignore#P' 1 "$d" 2>/dev/null; done; return 0; }
no_sync
if [ ! -f node_modules/.ready ] || [ package-lock.json -nt node_modules/.ready ]; then
  echo "First run: installing. This takes a few minutes."
  npm ci --no-audit --no-fund && rm -rf apps/api/dist apps/web/.next && no_sync && touch node_modules/.ready || { read -r -p "Installation failed. Press Enter to close."; exit 1; }
fi
node scripts/start.mjs --demo --open || read -r -p "Stopped. Press Enter to close."

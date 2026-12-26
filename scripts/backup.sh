#!/bin/sh
# Saves a compressed copy of the production database to ./backups and keeps the last 30. Run it daily from cron.
set -eu
cd "$(dirname "$0")/.."; mkdir -p backups
f="backups/microfinance-$(date +%Y%m%d-%H%M%S).dump"
docker compose exec -T db pg_dump -U microfinance -Fc microfinance > "$f.part"
mv "$f.part" "$f"
ls -1t backups/*.dump | tail -n +31 | xargs -r rm --
echo "Saved $f"

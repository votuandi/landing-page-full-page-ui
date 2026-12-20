#!/bin/sh
set -eu
case "${1:-}" in
  worker)
    cd /app/apps/worker
    exec node --import tsx src/main.ts ;;
  migrate)
    : "${MIGRATION_DATABASE_URL:?}" "${PLATFORM_DATABASE_URL:?}"
    cd /app/packages/db
    node_modules/.bin/prisma migrate deploy
    unset MIGRATION_DATABASE_URL
    exec node --import tsx scripts/plans-sync.ts ;;
  demo)
    cd /app/packages/db
    exec node --import tsx /app/infra/vps/demo.mjs ;;
  *) echo "Chọn worker, migrate hoặc demo" >&2; exit 2 ;;
esac

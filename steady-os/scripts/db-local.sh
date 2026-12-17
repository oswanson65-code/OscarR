#!/usr/bin/env bash
# Create (or with --reset, recreate) a local Postgres database for development and tests.
# Applies the Supabase stand-in (supabase/local/auth-shim.sql) and then every migration in order.
# Never point this at a Supabase project: use `supabase db push` there (docs/setup.md).
set -euo pipefail
cd "$(dirname "$0")/.."
ADMIN_URL="${LOCAL_ADMIN_URL:-postgres://postgres:postgres@localhost:5432/postgres}"
DB="${1:-steady_dev}"
RESET="${2:-}"
case "$ADMIN_URL" in *localhost*|*127.0.0.1*) ;; *) echo "Refusing: LOCAL_ADMIN_URL must point at localhost" >&2; exit 1;; esac
if [ "$RESET" = "--reset" ]; then
  psql "$ADMIN_URL" -qc "drop database if exists $DB with (force)"
fi
if ! psql "$ADMIN_URL" -tAc "select 1 from pg_database where datname = '$DB'" | grep -q 1; then
  psql "$ADMIN_URL" -qc "create database $DB"
fi
URL="${ADMIN_URL%/*}/$DB"
if psql "$URL" -tAc "select to_regclass('public.organizations')" | grep -q organizations; then
  echo "Database $DB already migrated (use: npm run db:local -- $DB --reset)"; exit 0
fi
psql "$URL" -q -v ON_ERROR_STOP=1 -f supabase/local/auth-shim.sql
for f in supabase/migrations/*.sql; do
  echo "Applying $f"
  psql "$URL" -q -v ON_ERROR_STOP=1 -f "$f"
done
echo "Ready: $URL"

#!/usr/bin/env sh
# One command to a working local Cairn with demo data:
#
#   npm run dev:demo
#
#  1. starts (or reuses) the local PostgreSQL of dev-db.sh and rebuilds the
#     synthetic Blokli index, registered as the data source piz-palu-prod;
#  2. writes .env.local, only if there is none. An existing one is never
#     touched: the lines it should hold are printed instead;
#  3. imports examples/bundles/gnosis-vpn.json through the app's own install
#     code (private, like any import; it is safe to run again).
#
# DEV_DB_PORT and DEV_DB_DATA are passed on to dev-db.sh.
set -eu

ROOT=$(cd "$(dirname "$0")/.." && pwd)
cd "$ROOT"

# A database variable exported in the shell wins over .env.local, silently.
warn_if_set() {
  eval "value=\${$1:-}"
  if [ -n "$value" ]; then
    echo "Warning: $1 is set in your shell and overrides .env.local; unset it" >&2
    echo "(unset $1) unless you mean it." >&2
  fi
}
warn_if_set APP_DATABASE_URL
warn_if_set APP_CHARTS_DATABASE_URL
warn_if_set APP_FRAGMENTS_DATABASE_URL
warn_if_set DATA_SOURCES

OUT=$(sh scripts/dev-db.sh --blokli)
LINES=$(printf '%s\n' "$OUT" | grep -E '^(APP_[A-Z_]*DATABASE_URL|DATA_SOURCES)=')

# The import talks to the database dev-db.sh just started, whatever the shell
# or .env.local say.
APP_DATABASE_URL=$(printf '%s\n' "$LINES" | sed -n 's/^APP_DATABASE_URL=//p')
APP_CHARTS_DATABASE_URL=$(printf '%s\n' "$LINES" | sed -n 's/^APP_CHARTS_DATABASE_URL=//p')
APP_FRAGMENTS_DATABASE_URL=$(printf '%s\n' "$LINES" | sed -n 's/^APP_FRAGMENTS_DATABASE_URL=//p')
export APP_DATABASE_URL APP_CHARTS_DATABASE_URL APP_FRAGMENTS_DATABASE_URL
node --import ./test/loader.mjs scripts/import-example-bundle.ts

echo
if [ -e .env.local ]; then
  echo ".env.local exists and was left alone. It must hold these lines (keep your"
  echo "own CAIRN_SUPER_ADMIN_PASSWORD_HASH, or CAIRN_EDITOR_PASSWORD_HASH):"
  echo
  printf '%s\n' "$LINES"
  echo
  echo "Start the app with: npm run dev"
  echo "Sign in with your existing super admin password."
else
  PASSWORD=$(od -An -tx1 -N9 /dev/urandom | tr -d ' \n')
  HASH=$(printf '%s' "$PASSWORD" | node scripts/hash-password.mjs)
  (
    umask 077
    {
      printf '%s\n' "$LINES"
      printf 'CAIRN_SUPER_ADMIN_PASSWORD_HASH=%s\n' "$HASH"
    } >.env.local
  )
  echo "Wrote .env.local."
  echo
  echo "Start the app with: npm run dev"
  echo "Open http://localhost:3000/ and sign in with the super admin password: $PASSWORD"
fi

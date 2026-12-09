#!/usr/bin/env sh
# Run a command with a throwaway PostgreSQL for the integration tests.
#
#   sh scripts/with-test-db.sh npm test
#
# Starts a private server listening on a unix socket only, in a temporary
# directory, trusts every local connection and sets TEST_ADMIN_DATABASE_URL to
# its superuser. The server and everything in it are removed when the command
# ends, however it ends. Needs initdb and pg_ctl on PATH: the Nix dev shell has
# them, and so does the `tests` check in flake.nix, which runs this same script.
set -eu

[ "$#" -gt 0 ] || { echo "usage: $0 <command> [args...]" >&2; exit 2; }

# A unix socket path is limited to about 100 bytes, which a long $TMPDIR can
# exceed, so the socket gets a short directory of its own.
dir=$(mktemp -d "${TMPDIR:-/tmp}/cairn-pg.XXXXXX")
socket=$(mktemp -d /tmp/cairn-sock.XXXXXX 2>/dev/null || mktemp -d "$dir/s.XXXXXX")

cleanup() {
  pg_ctl -D "$dir/data" -m immediate stop >/dev/null 2>&1 || true
  rm -rf "$dir" "$socket"
}
trap cleanup EXIT INT TERM

initdb -D "$dir/data" -U postgres --auth=trust --encoding=UTF8 --no-sync >/dev/null
pg_ctl -D "$dir/data" -w -l "$dir/log" \
  -o "-c listen_addresses='' -c unix_socket_directories='$socket' -c fsync=off -c max_connections=200" \
  start >/dev/null || { cat "$dir/log" >&2; exit 1; }

export TEST_ADMIN_DATABASE_URL="postgresql://postgres@localhost/postgres?host=$socket"
"$@"

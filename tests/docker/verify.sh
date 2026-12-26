#!/usr/bin/env bash
# Verifies the production containers end to end: start, replicate, stop on SIGTERM, lose the
# volume, restore. Needs Docker only. Uses its own Compose project and never reads your .env files.
set -euo pipefail

cd "$(dirname "$0")/../.."
workdir=$(mktemp -d)
git ls-files -z --cached --others --exclude-standard -- . ':!.agents' ':!.claude' |
  tar --null --files-from=- --create | tar --extract --directory "$workdir"
cd "$workdir"
cp .env.example .env
cp .env.litestream.example .env.litestream

compose() {
  docker compose --project-name paddock-verify --file compose.yml --file tests/docker/compose.test.yml "$@"
}
cleanup() {
  status=$?
  if [ "$status" -ne 0 ]; then
    compose logs || true
  fi
  compose down --volumes --timeout 1 >/dev/null 2>&1 || true
  rm -rf "$workdir"
  exit "$status"
}
trap cleanup EXIT

fail() {
  echo "FAILED: $1" >&2
  exit 1
}

# Runs SQL in the bot container and prints the first column of the first row.
query() {
  compose exec -T bot node --input-type=module -e '
    import Database from "better-sqlite3";
    const statement = new Database("/data/paddock.db").prepare(process.argv[1]);
    console.log(statement.reader ? statement.pluck().get() : statement.run().changes);
  ' "$1"
}

wait_for_bot() {
  for _ in $(seq 30); do
    if compose logs bot | grep -q "Database initialized"; then
      return
    fi
    sleep 1
  done
  fail "the bot did not initialize its database"
}

# Litestream opens the database on its first check, a second after it starts. Stopped before that,
# it skips its final sync, and the data is only in the volume.
wait_for_replication() {
  for _ in $(seq 30); do
    if compose run --rm restore ltx -level all /data/paddock.db 2>/dev/null | grep -q "^[0-9]"; then
      return
    fi
    sleep 1
  done
  fail "Litestream did not start replicating"
}

compose build
compose up --detach s3

echo "== First start with an empty bucket"
compose up --detach
wait_for_bot
wait_for_replication

echo "== Write, then stop with SIGTERM straight away"
query "UPDATE seasons SET name = 'restored-marker'"
compose stop bot litestream
compose logs bot | grep -q "Shutdown complete" || fail "the bot did not shut down gracefully"
exit_code=$(docker inspect --format '{{.State.ExitCode}}' "$(compose ps --all --quiet bot)")
[ "$exit_code" = 0 ] || fail "the bot exited with $exit_code"

echo "== Lose the volume, then start again"
compose rm --force bot litestream restore
docker volume rm paddock-verify_data
compose up --detach
wait_for_bot
[ "$(query "SELECT name FROM seasons")" = "restored-marker" ] || fail "the last write was not restored"
[ "$(query "PRAGMA integrity_check")" = "ok" ] || fail "the restored database is corrupt"

echo "== Refuse to start empty while the replica is unreachable"
compose rm --force --stop bot litestream restore s3
docker volume rm paddock-verify_data
if compose up --detach bot; then
  fail "the containers started without a replica"
fi
compose logs restore | grep -q "ListObjectsV2" || fail "restore failed for another reason"
[ -z "$(compose ps --quiet bot)" ] || fail "the bot is running without its database"

echo "OK"

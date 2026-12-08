#!/usr/bin/env bash
set -euo pipefail
umask 077

if [[ $# != 1 || ! -f "$1" ]]; then
  printf 'Usage: bash ops/restore.sh /path/to/sprint-data.tar.gpg\n' >&2
  exit 1
fi
archive=$(realpath -- "$1")
cd -- "$(dirname -- "$0")/.."
if [[ -e .env || -e ops/tls ]]; then
  printf 'Restore into a fresh clone before running ops/setup.sh.\n' >&2
  exit 1
fi

docker=(docker)
if ! docker info > /dev/null 2>&1; then
  docker=(sudo docker)
  "${docker[@]}" info > /dev/null
fi
export COMPOSE_PROJECT_NAME=${COMPOSE_PROJECT_NAME:-sprint-restored}
compose=("${docker[@]}" compose)
for database in inventory audit; do
  volume="${COMPOSE_PROJECT_NAME}_$database"
  if "${docker[@]}" volume inspect "$volume" > /dev/null 2>&1; then
    printf 'Volume %s already exists. Choose a new COMPOSE_PROJECT_NAME.\n' "$volume" >&2
    exit 1
  fi
done

if [[ -t 0 ]]; then
  export GPG_TTY
  GPG_TTY=$(tty)
fi
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
gpg --decrypt --output "$work/backup.tar" -- "$archive"
tar -xf "$work/backup.tar" -C "$work" -- .env ops/tls inventory.dump audit.dump
for file in .env ops/tls/ca.crt ops/tls/ca.key ops/tls/server.crt ops/tls/server.key inventory.dump audit.dump; do
  [[ -s "$work/$file" ]] || { printf 'Backup is missing %s.\n' "$file" >&2; exit 1; }
done

cp -p -- "$work/.env" .env
cp -Rp -- "$work/ops/tls" ops/tls
"${compose[@]}" up -d --wait inventory audit
for database in inventory audit; do
  "${compose[@]}" exec -T "$database" pg_restore --exit-on-error --single-transaction -U "$database" -d "$database" < "$work/$database.dump"
done

sh ops/setup.sh
"${compose[@]}" up --build -d --wait
curl --fail --silent --show-error --retry 20 --retry-delay 2 --retry-all-errors --cacert ops/tls/ca.crt https://localhost:8443/api/health
printf '\nSprint is ready at https://localhost:8443. Trust ops/tls/ca.crt in your browser.\n'

#!/usr/bin/env bash
# Real MySQL integration check. Uses only a fresh test container.
set -euo pipefail
api_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
maven_bin="${MAVEN_BIN:-mvn}"
command -v "$maven_bin" >/dev/null || { echo 'Maven not found; install Maven or set MAVEN_BIN.' >&2; exit 1; }
docker info --format '{{.ServerVersion}}' >/dev/null
export MYSQL_ROOT_PASSWORD
MYSQL_ROOT_PASSWORD="$(openssl rand -hex 24)"
container_id="$(docker run --rm --detach --publish 127.0.0.1::3306 \
  --env MYSQL_ROOT_PASSWORD --env MYSQL_DATABASE=seating_test mysql:8.4)"
trap 'docker stop "$container_id" >/dev/null 2>&1 || true' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
ready=false
for ((attempt=0; attempt<90; attempt++)); do
  if docker exec "$container_id" mysqladmin ping --protocol=tcp -h127.0.0.1 --silent >/dev/null 2>&1; then
    ready=true
    break
  fi
  sleep 1
done
if [[ "$ready" != true ]]; then
  echo 'Isolated MySQL did not start.' >&2
  exit 1
fi
endpoint="$(docker port "$container_id" 3306/tcp)"
[[ "$endpoint" =~ ^127\.0\.0\.1:[0-9]+$ ]] || { echo 'Unexpected MySQL binding.' >&2; exit 1; }
cd "$api_dir"
DB_URL="jdbc:mysql://$endpoint/seating_test" DB_USER=root DB_PASSWORD="$MYSQL_ROOT_PASSWORD" \
  LOCAL_EDITOR_PASSWORD=editor-local LOCAL_VIEWER_PASSWORD=viewer-local LOCAL_OUTSIDER_PASSWORD=outsider-local \
  "$maven_bin" -B verify

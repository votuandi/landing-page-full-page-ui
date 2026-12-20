#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
[[ $# == 1 && $1 =~ ^[0-9a-f]{40}$ ]] || { echo 'deploy.sh <sha 40 hex>' >&2; exit 2; }
export IMAGE_TAG=$1
exec 9<.
flock -n 9 || { echo 'Deploy đang chạy' >&2; exit 1; }
dc() { docker compose "$@"; }
dc config -q
# Dùng giá trị Compose đã nội suy, không chạy .env như mã shell.
settings=$(dc config --environment)
if grep -qE '^[A-Z_]+=GENERATE(_BASE64)?$' <<<"$settings"; then
  echo 'Cần tạo secret bằng bootstrap.sh' >&2
  exit 1
fi
if [[ $(sed -n 's/^ADMIN_SESSION_SECRET=//p' <<<"$settings") == "$(sed -n 's/^CONSOLE_SESSION_SECRET=//p' <<<"$settings")" ]]; then
  echo 'Hai realm cần secret khác nhau' >&2
  exit 1
fi
if ! grep -qx LOCAL_TLS=1 <<<"$settings"; then
  grep -q '^CLOUDFLARE_API_TOKEN=.' <<<"$settings" || { echo 'Thiếu token DNS' >&2; exit 1; }
fi
if ! grep -qx LOCAL_IMAGES=1 <<<"$settings"; then
  dc pull web1 admin console worker caddy postgres redis
fi
unset settings
dc up -d --no-recreate --wait --wait-timeout 120 postgres redis
dc run --rm --no-deps migrate
up() { dc up -d --no-deps --wait --wait-timeout 120 "$@"; }
# Worker tạo volume với thư mục tenants và UID 1001 trước các app khác.
up worker
up admin console

pool() {
  dc exec -T -e "WEB_UPSTREAMS=$1" caddy caddy reload --config /etc/caddy/Caddyfile --force
}
healthy() {
  local id
  id=$(dc ps -q "$1") || return 1
  [[ -n $id && $(docker inspect -f '{{.State.Health.Status}}' "$id") == healthy ]]
}
roll() {
  healthy "$2" || { echo "$2 chưa healthy" >&2; exit 1; }
  pool "$2:3000"
  up "$1"
}
edge=$(dc ps -q caddy)
if [[ -z $edge ]]; then
  up web1 web2
  up caddy
else
  # Nếu đợt trước hỏng ở web2 thì khôi phục web2 trước.
  first=web1 second=web2
  if ! healthy web2; then first=web2 second=web1; fi
  roll "$first" "$second"
  roll "$second" "$first"
  pool 'web1:3000 web2:3000'
fi
echo "Đã deploy $IMAGE_TAG"

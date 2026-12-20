#!/usr/bin/env bash
# Linux. Cần hai bộ image local, mỗi bộ có tag SHA đầy đủ.
set -euo pipefail
cd "$(dirname "$0")"
first=${1:?Usage: smoke-compose.sh FIRST_SHA SECOND_SHA}
second=${2:?Thiếu SHA thứ hai}
[[ $first =~ ^[0-9a-f]{40}$ && $second =~ ^[0-9a-f]{40}$ ]]
export IMAGE_PREFIX=solar-e10s02 IMAGE_TAG=$first LOCAL_IMAGES=1 LOCAL_TLS=1
old=$(docker image inspect --format '{{.Id}}' "$IMAGE_PREFIX-web:$first")
new=$(docker image inspect --format '{{.Id}}' "$IMAGE_PREFIX-web:$second")
[[ $old != "$new" ]] || { echo "Cần hai image web khác nhau" >&2; exit 1; }

tmp=$(mktemp -d)
export COMPOSE_PROJECT_NAME=solar-smoke-${tmp##*.}
COMPOSE_PROJECT_NAME=${COMPOSE_PROJECT_NAME,,}
export COMPOSE_ENV_FILES=$tmp/.env
export COMPOSE_FILE=$PWD/docker-compose.yml
export BIND_IP=127.0.0.1 HTTP_PORT=${SMOKE_HTTP_PORT:-18080} HTTPS_PORT=${SMOKE_HTTPS_PORT:-18443}
export PLATFORM_DOMAIN=platform.test DEMO_COUNT=${DEMO_COUNT:-1}
bash bootstrap.sh --env-only "$COMPOSE_ENV_FILES"
cleanup() {
  docker rm -f "$COMPOSE_PROJECT_NAME-k6" >/dev/null 2>&1 || :
  docker compose down -v --remove-orphans
  rm -rf "$tmp"
}
trap cleanup EXIT

request() {
  curl --silent --show-error --noproxy '*' --max-time 20 --path-as-is --cacert "$tmp/ca.crt" \
    --resolve "$1.$PLATFORM_DOMAIN:$HTTPS_PORT:$BIND_IP" "https://$1.$PLATFORM_DOMAIN:$HTTPS_PORT$2" "${@:3}"
}
verify() {
  for service in web1 web2; do
    [[ $(docker inspect --format '{{.Image}}' "$(docker compose ps -q "$service")") == "$1" ]]
  done
  request demo / -f --retry 3 --retry-connrefused -o "$tmp/page"
  grep -Fq 'Demo t15' "$tmp/page"
  [[ $(request media /tenants/test/public.txt -f) == public ]]
  for path in /private/test.txt /quarantine/test.txt /tenants/../private/test.txt /tenants/%2e%2e/quarantine/test.txt; do
    [[ $(request media "$path" -o /dev/null -w '%{http_code}') =~ ^40[034]$ ]]
  done
}
bash deploy.sh "$first"
docker compose run --rm --no-deps -e DEMO_COUNT demo
docker compose cp caddy:/data/caddy/pki/authorities/local/root.crt "$tmp/ca.crt"
chmod 644 "$tmp/ca.crt"
docker compose exec -T worker sh -ec '
  cd /media
  mkdir -p tenants/test private quarantine
  echo public >tenants/test/public.txt
  echo private >private/test.txt
  echo quarantine >quarantine/test.txt'
verify "$old"
for host in demo-t15.admin console; do
  [[ $(request "$host" /dang-nhap -o /dev/null -w '%{http_code}') == 200 ]]
done
echo "HTTPS demo OK after ${SECONDS}s"
docker run --rm --network host --name "$COMPOSE_PROJECT_NAME-k6" \
  -v "$PWD/k6.js:/test.js:ro" -v "$tmp/ca.crt:/ca.crt:ro" -e SSL_CERT_FILE=/ca.crt \
  -e TARGET_IP="$BIND_IP" -e HTTPS_PORT -e PLATFORM_DOMAIN -e DEMO_COUNT -e DURATION -e VUS \
  grafana/k6:latest run --quiet /test.js >"$tmp/k6.log" 2>&1 &
pid=$!
for i in {1..60}; do
  grep -q DEMO_READY "$tmp/k6.log" && break
  kill -0 "$pid" 2>/dev/null || break
  sleep 1
done
grep -q DEMO_READY "$tmp/k6.log" || { cat "$tmp/k6.log"; exit 1; }
echo "$(date -Is) deploy $first → $second"
export IMAGE_TAG=$second
bash deploy.sh "$second"
verify "$new"
echo "$(date -Is) web1 + web2 OK"
sleep 2
kill -0 "$pid" || { cat "$tmp/k6.log"; echo 'Tăng DURATION để phủ deploy'; exit 1; }
result=0
wait "$pid" || result=$?
cat "$tmp/k6.log"
exit "$result"

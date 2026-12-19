#!/usr/bin/env bash
# E9-S02: mạng giả lập Internet chỉ nối với Caddy. Không publish cổng ra host.
set -euo pipefail
cd "$(dirname "$0")"
test -s Caddyfile
tmp=$(mktemp -d)
id=solar-tls-${tmp##*.}
cleanup() {
  if [[ $? != 0 ]]; then
    for name in worker caddy pebble; do docker logs "$id-$name" 2>&1 | tail -30 || :; done
  fi
  docker rm -f "$id-client" "$id-worker" "$id-caddy" "$id-pebble" >/dev/null 2>&1 || :
  docker network rm "$id" "$id-edge" >/dev/null 2>&1 || :
  rm -rf "$tmp"
}
trap cleanup EXIT
# Dùng CA nội bộ cho platform và Pebble cho custom. Giữ nguyên ask và routing.
sed -e '/^{$/a\ acme_ca https://pebble:14000/dir\n acme_ca_root /test/ca.pem' \
    -e 's/admin:3000/admin:3001/;s/console:3000/console:3002/' \
    -e 's/dns cloudflare .*/issuer internal/' \
    -e '/^console\./a\ tls internal' Caddyfile >"$tmp/Caddyfile"
docker network create --internal "$id" >/dev/null
docker network create --internal "$id-edge" >/dev/null
docker create --network "$id" --network-alias pebble --name "$id-pebble" \
  -e PEBBLE_VA_NOSLEEP=1 -e PEBBLE_WFE_NONCEREJECT=0 \
  -v "$tmp:/testdata:ro" ghcr.io/letsencrypt/pebble@sha256:0c81f05db371f436c97fb894bd6d2ab8fc9c8e2ce40f8bef8a8e15941bcd75ef -config /testdata/config.json >/dev/null
docker cp "$id-pebble:/test/certs/pebble.minica.pem" "$tmp/ca.pem"
docker cp "$id-pebble:/test/config/pebble-config.json" "$tmp/config.json"
sed -i 's/"httpPort": 5002/"httpPort": 80/;s/"tlsPort": 5001/"tlsPort": 443/' "$tmp/config.json"
docker start "$id-pebble" >/dev/null
docker run -d --network "$id" --network-alias worker --network-alias web --network-alias admin --network-alias console \
  --name "$id-worker" -v "$tmp/ca.pem:/ca.pem:ro" -v "$PWD/../../apps/worker/src/domainServer.ts:/domainServer.ts:ro" \
  -v "$PWD/smoke-worker.mjs:/worker.mjs:ro" node:22-slim node --experimental-strip-types /worker.mjs >/dev/null
docker run -d --network "$id" --network-alias verified.example.net --name "$id-caddy" \
  -e PLATFORM_DOMAIN=platform.test -v "$tmp:/test:ro" caddy:2-alpine caddy run --config /test/Caddyfile >/dev/null
docker network connect --alias edge "$id-edge" "$id-caddy"
docker run -d --network "$id-edge" --name "$id-client" -v "$tmp:/test:ro" node:22-slim sleep 180 >/dev/null
docker exec "$id-worker" node --input-type=module -e '
  import https from "node:https";
  https.get("https://pebble:15000/roots/0", {ca:(await import("node:fs")).readFileSync("/ca.pem")}, r=>r.pipe(process.stdout))' >"$tmp/root.pem"
docker cp "$id-caddy:/data/caddy/pki/authorities/local/root.crt" "$tmp/platform.pem"
worker_ip=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$id-worker")
docker exec -i "$id-client" node --input-type=module - "$worker_ip" < smoke-client.mjs
docker logs "$id-pebble" >"$tmp/orders" 2>&1
[[ $(grep -c 'Added order' "$tmp/orders") == 1 ]]
grep 'Issued certificate' "$tmp/orders"
! grep -E '(pending|unknown)\.example\.net' "$tmp/orders" || exit 1
docker exec "$id-worker" touch /removed
docker exec -i "$id-client" node --input-type=module - removed < smoke-client.mjs

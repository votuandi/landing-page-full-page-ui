#!/usr/bin/env bash
# Private test PKI and echo upstream. No public DNS, no Cloudflare account.
set -euo pipefail
cd "$(dirname "$0")"
tmp=$(mktemp -d)
container=
cleanup() {
  if [[ -n "$container" ]]; then docker rm -f "$container" >/dev/null; fi
  rm -rf "$tmp"
}
trap cleanup EXIT
mkdir "$tmp/conf" "$tmp/tls"
cat > "$tmp/conf/web.conf" <<'WEB'
server {
    listen 127.0.0.1:3000;
    return 200 "$http_host $http_x_forwarded_host $http_x_forwarded_proto";
}
WEB

issue() {
  openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -subj "/CN=$1" \
    -keyout "$tmp/$1.key" -out "$tmp/$1.csr" 2>/dev/null
  openssl x509 -req -days 1 -in "$tmp/$1.csr" -out "$tmp/$1.pem" \
    -CA "$tmp/ca.pem" -CAkey "$tmp/ca.key" -CAcreateserial -extfile <(printf '%s\n' "$2")
}
openssl req -x509 -days 1 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes \
  -subj /CN=TestCA -keyout "$tmp/ca.key" -out "$tmp/ca.pem" 2>/dev/null
issue origin $'extendedKeyUsage=serverAuth\nsubjectAltName=DNS:client.test,DNS:www.client.test'
issue edge extendedKeyUsage=clientAuth
cp "$tmp"/{origin.key,origin.pem,ca.pem} "$tmp/tls/"
cp origin.conf "$tmp/conf/"
container=$(docker run -d --add-host web:127.0.0.1 -p 127.0.0.1::443 \
  -v "$tmp/conf:/etc/nginx/conf.d:ro" -v "$tmp/tls:/etc/nginx/tls:ro" nginx:1.27-alpine)
port=$(docker port "$container" 443/tcp | cut -d: -f2)
edge=(--cert "$tmp/edge.pem" --key "$tmp/edge.key")
request() {
  curl -sS --noproxy '*' --retry 3 --retry-all-errors --max-time 5 \
    --resolve "$host:$port:127.0.0.1" --cacert "$tmp/ca.pem" \
    -H 'X-Forwarded-Host: fake.test' -H 'CF-Connecting-IP: 192.0.2.1' \
    "https://$host:$port$1" "${@:2}"
}
for host in client.test www.client.test; do
  [[ $(request / -o /dev/null -w '%{http_code}') == 403 ]]
  [[ $(request / "${edge[@]}") == "$host $host https" ]]
  [[ $(request / "${edge[@]}" -H 'Host: fake.test' -o /dev/null -w '%{http_code}') == 421 ]]
  for path in /api/health /api/revalidate /%73ites/private; do
    [[ $(request "$path" "${edge[@]}" -o /dev/null -w '%{http_code}') == 404 ]]
  done
  echo "PASS $host TLS + mTLS, direct denied, SNI/Host, internal routes"
done

#!/usr/bin/env bash
# VPS Ubuntu 24.04 mới, SSH trên cổng 22.
set -euo pipefail
cd "$(dirname "$0")"

generate_env() (
  umask 077
  [[ ! -e "$1" ]] || exit 0
  tmp=$(mktemp "$1.XXXXXX")
  trap 'rm -f "$tmp"' EXIT
  while IFS= read -r line || [[ -n $line ]]; do
    case $line in
      *=GENERATE) line="${line%=*}=$(openssl rand -hex 32)" ;;
      *=GENERATE_BASE64) line="${line%=*}=$(openssl rand -base64 32)" ;;
    esac
    printf '%s\n' "$line"
  done <.env.example >"$tmp"
  ln -T "$tmp" "$1"
)

if [[ ${1:-} == --env-only ]]; then
  generate_env "${2:-.env}"
  exit
fi
source /etc/os-release
[[ $# == 0 && $EUID == 0 && $ID == ubuntu && $VERSION_ID == 24.04 ]] || {
  echo 'Cần quyền root trên Ubuntu 24.04' >&2
  exit 1
}
[[ -z ${SSH_CONNECTION:-} || ${SSH_CONNECTION##* } == 22 ]] && ss -Hln 'sport = :22' | grep -q LISTEN || {
  echo 'Kiểm tra SSH cổng 22 trước khi bật firewall' >&2
  exit 1
}

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y docker.io docker-compose-v2 ufw fail2ban unattended-upgrades openssl curl
ufw default deny incoming
ufw default allow outgoing
for port in 22 80 443; do ufw allow "$port/tcp"; done
ufw --force enable
printf '[sshd]\nenabled = true\nbackend = systemd\n' >/etc/fail2ban/jail.d/solar.local
cat >/etc/apt/apt.conf.d/20auto-upgrades <<'APT'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
APT
systemctl enable --now docker unattended-upgrades fail2ban
systemctl restart fail2ban
docker compose version

swap=/solar.swap
if [[ -z $(swapon --noheadings --show=NAME) ]]; then
  if [[ ! -e $swap ]]; then
    (umask 077; dd if=/dev/zero of="$swap" bs=1M count=2048 status=none)
    mkswap "$swap"
  fi
  swapon "$swap"
fi
if swapon --noheadings --show=NAME | grep -Fxq "$swap" && ! grep -q "^$swap " /etc/fstab; then
  echo "$swap none swap sw 0 0" >>/etc/fstab
fi
generate_env .env

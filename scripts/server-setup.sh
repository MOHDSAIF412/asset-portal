#!/usr/bin/env bash
# Prepares a fresh Ubuntu server for the portal. Run once, as root, from the project folder:
#   sudo bash scripts/server-setup.sh portal.example.com
# Installs Docker, turns on the firewall and automatic security updates, adds swap on small servers and
# writes .env with random secrets. It never overwrites an existing .env and does not start the portal.
set -euo pipefail

DOMAIN="${1:-}"
[[ "$DOMAIN" =~ ^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$ && "$DOMAIN" == *.* ]] || { echo "Usage: sudo bash scripts/server-setup.sh portal.example.com" >&2; exit 2; }
[ "$(id -u)" = 0 ] || { echo "Run with sudo." >&2; exit 2; }
cd "$(dirname "$0")/.."
[ -f docker-compose.online.yml ] || { echo "docker-compose.online.yml not found next to scripts/" >&2; exit 2; }

if [ "${SKIP_SYSTEM:-}" != "yes" ]; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -q
  apt-get install -yq ca-certificates curl unattended-upgrades openssl
  if ! docker compose version > /dev/null 2>&1; then
    install -m 0755 -d /etc/apt/keyrings
    curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
    # shellcheck disable=SC1091
    echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" > /etc/apt/sources.list.d/docker.list
    apt-get update -q
    apt-get install -yq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  fi
  if grep -qi oraclecloud /sys/class/dmi/id/chassis_asset_tag 2>/dev/null; then
    # Oracle's Ubuntu images come with their own iptables rules, and Oracle warns that ufw can stop the
    # server from starting again. Add the two web ports to those rules, above the final REJECT.
    for port in 443 80; do
      iptables -C INPUT -p tcp --dport "$port" -j ACCEPT 2>/dev/null || iptables -I INPUT -p tcp --dport "$port" -j ACCEPT
      if [ -f /etc/iptables/rules.v4 ] && ! grep -q -- "-A INPUT -p tcp --dport $port -j ACCEPT" /etc/iptables/rules.v4; then
        sed -i "0,/^-A INPUT .*-j REJECT/s//-A INPUT -p tcp --dport $port -j ACCEPT\n&/" /etc/iptables/rules.v4
      fi
    done
  else
    apt-get install -yq ufw
    # Allow whatever port SSH uses now BEFORE switching the firewall on, or the server locks you out.
    for port in $(sshd -T 2>/dev/null | awk '$1=="port"{print $2}'); do ufw allow "$port/tcp"; done
    ufw allow 22/tcp
    ufw allow 80/tcp
    ufw allow 443
    ufw --force enable
  fi
  printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n' > /etc/apt/apt.conf.d/20auto-upgrades
  # Building the portal needs more memory than running it.
  if [ "$(awk '/MemTotal/{print int($2/1024)}' /proc/meminfo)" -lt 7000 ] && ! swapon --show | grep -q .; then
    fallocate -l 4G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
    echo '/swapfile none swap sw 0 0' >> /etc/fstab
  fi
fi

if [ -f .env ]; then
  echo ".env already exists; left as it is."
else
  # Hex only: no character that Docker Compose or a connection string would read as special.
  admin_pw="Ap1-$(openssl rand -hex 10)"
  umask 077
  cat > .env <<ENV
COMPOSE_FILE=docker-compose.yml:docker-compose.online.yml
PORTAL_DOMAIN=$DOMAIN
POSTGRES_USER=portal
POSTGRES_DB=portal
POSTGRES_PASSWORD=$(openssl rand -hex 24)
APP_SECRET=$(openssl rand -hex 32)
SEED_ORG_NAME=My FM Company
SEED_ORG_CODE=ORG
SEED_ADMIN_USER_ID=admin
SEED_ADMIN_PASSWORD=$admin_pw
SEED_DEMO_DATA=false
BACKUP_INTERVAL_HOURS=24
BACKUP_KEEP_DAYS=14
ENV
  echo "Wrote .env. First sign-in: user ID admin, password $admin_pw (you choose a new one straight away)."
  echo "Copy .env into a password manager now."
fi
echo "Next: follow docs/GO-ONLINE.md from step 4."

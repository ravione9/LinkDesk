#!/usr/bin/env bash
# Deploy LinkDesk under /opt/LinkDesk (Docker Compose).
set -euo pipefail

REPO_URL="${LINKDESK_REPO:-https://github.com/ravione9/LinkDesk.git}"
INSTALL_DIR="${LINKDESK_DIR:-/opt/LinkDesk}"

if ! command -v docker >/dev/null 2>&1; then
  echo "Docker is not installed. Install Docker Engine + compose plugin first." >&2
  exit 1
fi
if ! docker compose version >/dev/null 2>&1; then
  echo "docker compose plugin not found." >&2
  exit 1
fi

if [[ ! -d "$INSTALL_DIR" ]]; then
  if [[ ! -w /opt ]]; then
    sudo mkdir -p /opt
    sudo git clone "$REPO_URL" "$INSTALL_DIR"
    sudo chown -R "$(whoami):$(id -gn)" "$INSTALL_DIR"
  else
    git clone "$REPO_URL" "$INSTALL_DIR"
  fi
fi

cd "$INSTALL_DIR"
if [[ -d .git ]]; then
  git pull --ff-only
fi

if [[ ! -f .env ]]; then
  cp .env.example .env
  echo "Created .env from .env.example — edit DB_PASSWORD in $INSTALL_DIR/.env if needed."
fi

docker compose up --build -d

echo ""
echo "LinkDesk is starting. Open: http://$(hostname -I | awk '{print $1}'):${PORT:-3015}"
echo "First visit: create the administrator account, then configure Settings."
echo ""
echo "Auto-update from GitHub (optional, on the server):"
echo "  sudo bash scripts/install-auto-update-cron.sh"
echo "  sudo LINKDESK_DIR=$INSTALL_DIR bash scripts/auto-update.sh"
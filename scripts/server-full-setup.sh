#!/usr/bin/env bash
#
# LinkDesk — full install on a fresh Linux server:
#   • Docker Engine + Compose plugin
#   • git
#   • clone https://github.com/ravione9/LinkDesk.git → /opt/LinkDesk
#   • docker compose up --build -d
#
# Usage (on the server, as a user that can sudo):
#   curl -fsSL https://raw.githubusercontent.com/ravione9/LinkDesk/main/scripts/server-full-setup.sh -o /tmp/linkdesk-setup.sh
#   chmod +x /tmp/linkdesk-setup.sh
#   sudo /tmp/linkdesk-setup.sh
#
# Optional env:
#   LINKDESK_DIR=/opt/LinkDesk
#   LINKDESK_REPO=https://github.com/ravione9/LinkDesk.git
#   LINKDESK_PORT=3015
#   UFW_ALLOW_PORT=1   # open TCP port in ufw if ufw is active
#
set -euo pipefail

LINKDESK_REPO="${LINKDESK_REPO:-https://github.com/ravione9/LinkDesk.git}"
LINKDESK_DIR="${LINKDESK_DIR:-/opt/LinkDesk}"
LINKDESK_PORT="${LINKDESK_PORT:-3015}"
DEPLOY_USER="${SUDO_USER:-${USER:-root}}"

log() { echo "[linkdesk] $*"; }
die() { echo "[linkdesk] ERROR: $*" >&2; exit 1; }

need_root() {
  if [[ "${EUID:-$(id -u)}" -ne 0 ]]; then
    die "Run with sudo: sudo $0"
  fi
}

os_id() {
  # shellcheck disable=SC1091
  . /etc/os-release
  echo "${ID:-unknown}"
}

install_git() {
  if command -v git >/dev/null 2>&1; then return 0; fi
  log "Installing git…"
  case "$(os_id)" in
    ubuntu|debian)
      apt-get update -qq
      apt-get install -y git ca-certificates curl
      ;;
    rhel|centos|rocky|almalinux|ol|fedora)
      dnf install -y git ca-certificates curl || yum install -y git ca-certificates curl
      ;;
    *)
      die "Unsupported OS for auto git install. Install git manually."
      ;;
  esac
}

install_docker_debian() {
  local id codename
  id="$(os_id)"
  # shellcheck disable=SC1091
  . /etc/os-release
  codename="${VERSION_CODENAME:-}"
  [[ -n "$codename" ]] || die "Cannot detect VERSION_CODENAME"

  apt-get update -qq
  apt-get install -y ca-certificates curl gnupg

  install -m 0755 -d /etc/apt/keyrings
  if [[ "$id" == "ubuntu" ]]; then
    curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  else
    curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc
  fi
  chmod a+r /etc/apt/keyrings/docker.asc

  local arch repo
  arch="$(dpkg --print-architecture)"
  if [[ "$id" == "ubuntu" ]]; then
    repo="https://download.docker.com/linux/ubuntu"
  else
    repo="https://download.docker.com/linux/debian"
  fi

  echo "deb [arch=${arch} signed-by=/etc/apt/keyrings/docker.asc] ${repo} ${codename} stable" \
    > /etc/apt/sources.list.d/docker.list

  apt-get update -qq
  apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
}

install_docker_rhel() {
  dnf -y install dnf-plugins-core || yum install -y yum-utils
  dnf config-manager --add-repo https://download.docker.com/linux/centos/docker-ce.repo \
    || yum-config-manager --add-repo https://download.docker.com/linux/centos/docker-ce.repo
  dnf install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin \
    || yum install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
}

install_docker() {
  if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
    log "Docker already installed: $(docker --version)"
    return 0
  fi

  log "Installing Docker Engine + Compose plugin…"
  case "$(os_id)" in
    ubuntu|debian) install_docker_debian ;;
    rhel|centos|rocky|almalinux|ol|fedora) install_docker_rhel ;;
    *)
      die "Unsupported OS '$(os_id)'. Install Docker manually: https://docs.docker.com/engine/install/"
      ;;
  esac

  systemctl enable --now docker
  log "Docker installed: $(docker --version)"
}

add_user_to_docker() {
  if [[ "$DEPLOY_USER" == "root" ]]; then return 0; fi
  if id -nG "$DEPLOY_USER" 2>/dev/null | grep -qw docker; then return 0; fi
  log "Adding user $DEPLOY_USER to group docker (log out/in to use docker without sudo)"
  usermod -aG docker "$DEPLOY_USER" || true
}

clone_app() {
  install_git
  mkdir -p "$(dirname "$LINKDESK_DIR")"
  if [[ ! -d "$LINKDESK_DIR/.git" ]]; then
    log "Cloning $LINKDESK_REPO → $LINKDESK_DIR"
    [[ -d "$LINKDESK_DIR" ]] && die "$LINKDESK_DIR exists but is not a git repo"
    git clone "$LINKDESK_REPO" "$LINKDESK_DIR"
  else
    log "Updating existing repo in $LINKDESK_DIR"
    git -C "$LINKDESK_DIR" pull --ff-only
  fi
  if [[ "$DEPLOY_USER" != "root" ]]; then
    chown -R "$DEPLOY_USER":"$(id -gn "$DEPLOY_USER")" "$LINKDESK_DIR"
  fi
}

configure_env() {
  local envf="$LINKDESK_DIR/.env"
  if [[ ! -f "$envf" ]]; then
    log "Creating .env from .env.example"
    cp "$LINKDESK_DIR/.env.example" "$envf"
    if command -v openssl >/dev/null 2>&1; then
      local pass
      pass="ld-$(openssl rand -hex 8)"
      sed -i "s/^DB_PASSWORD=.*/DB_PASSWORD=${pass}/" "$envf" 2>/dev/null || \
        echo "DB_PASSWORD=${pass}" >> "$envf"
      log "Generated random DB_PASSWORD in .env (save it if you need direct MySQL access)"
    fi
  fi
  if grep -q '^PORT=' "$envf" 2>/dev/null; then
    sed -i "s/^PORT=.*/PORT=${LINKDESK_PORT}/" "$envf"
  else
    echo "PORT=${LINKDESK_PORT}" >> "$envf"
  fi
}

ufw_maybe() {
  [[ "${UFW_ALLOW_PORT:-0}" == "1" ]] || return 0
  if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q "Status: active"; then
    log "Opening ufw ports ${LINKDESK_PORT}/tcp, 3443/tcp, 443/tcp"
    ufw allow "${LINKDESK_PORT}/tcp" || true
    ufw allow 3443/tcp || true
    ufw allow 443/tcp || true
  fi
}

compose_up() {
  log "Building and starting containers (first run may take a few minutes)…"
  cd "$LINKDESK_DIR"
  # Script runs as root; compose reads .env from cwd
  docker compose up --build -d
}

print_done() {
  local ip
  ip="$(hostname -I 2>/dev/null | awk '{print $1}')"
  [[ -n "$ip" ]] || ip="SERVER_IP"
  log "Done."
  echo ""
  echo "  HTTP:    http://${ip}:${LINKDESK_PORT}"
  echo "  HTTPS:   https://${ip}:3443  or  https://${ip}  (after TLS in Settings; port 443 mapped in compose)"
  echo "  Path:    ${LINKDESK_DIR}"
  echo "  Logs:    cd ${LINKDESK_DIR} && docker compose logs -f app"
  echo "  Restart: cd ${LINKDESK_DIR} && docker compose up --build -d"
  echo "  Stop:    cd ${LINKDESK_DIR} && docker compose down"
  echo ""
  echo "  First browser visit: create the admin user, then open Settings (SMTP, Gmail, public URL)."
  echo ""
}

main() {
  need_root
  [[ -f /etc/os-release ]] || die "/etc/os-release not found — is this Linux?"
  log "OS: $(os_id) · deploy user: $DEPLOY_USER"
  install_docker
  add_user_to_docker
  clone_app
  configure_env
  ufw_maybe
  compose_up
  print_done
}

main "$@"
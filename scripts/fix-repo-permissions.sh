#!/usr/bin/env bash
# Fix /opt/LinkDesk ownership after accidental root edits (sudo chmod, sudo bash …).
# Usage: sudo LINKDESK_DIR=/opt/LinkDesk bash scripts/fix-repo-permissions.sh
set -euo pipefail

INSTALL_DIR="${LINKDESK_DIR:-/opt/LinkDesk}"

if [[ "$(id -un)" != "root" ]]; then
  echo "Run as root: sudo bash $0" >&2
  exit 1
fi

if [[ ! -d "$INSTALL_DIR" ]]; then
  echo "Missing $INSTALL_DIR" >&2
  exit 1
fi

OWNER="${LINKDESK_DEPLOY_USER:-}"
if [[ -z "$OWNER" ]]; then
  OWNER="$(stat -c '%U' "$INSTALL_DIR" 2>/dev/null || true)"
fi
if [[ -z "$OWNER" || "$OWNER" == "root" ]]; then
  OWNER="${SUDO_USER:-lenskart}"
fi
GROUP="$(id -gn "$OWNER" 2>/dev/null || echo "$OWNER")"

echo "chown -R ${OWNER}:${GROUP} $INSTALL_DIR"
chown -R "$OWNER:$GROUP" "$INSTALL_DIR"
chmod +x "$INSTALL_DIR/scripts/"*.sh 2>/dev/null || true
echo "OK — run git as $OWNER, e.g.:"
echo "  sudo -u $OWNER git -C $INSTALL_DIR -c safe.directory=$INSTALL_DIR fetch origin main"
echo "  sudo -u $OWNER git -C $INSTALL_DIR -c safe.directory=$INSTALL_DIR reset --hard origin/main"
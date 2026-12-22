#!/usr/bin/env bash
# One-shot: sync server checkout to origin/main (fixes local edits / blocked pull).
# Usage: sudo LINKDESK_DIR=/opt/LinkDesk bash scripts/server-sync-main.sh
set -euo pipefail

INSTALL_DIR="${LINKDESK_DIR:-/opt/LinkDesk}"
BRANCH="${LINKDESK_BRANCH:-main}"

if [[ ! -d "$INSTALL_DIR/.git" ]]; then
  echo "Not a git repo: $INSTALL_DIR" >&2
  exit 1
fi

OWNER="$(stat -c '%U' "$INSTALL_DIR" 2>/dev/null || echo "")"
if [[ "$(id -un)" == "root" ]]; then
  if [[ -z "$OWNER" || "$OWNER" == "root" ]]; then
    OWNER="${LINKDESK_DEPLOY_USER:-${SUDO_USER:-lenskart}}"
  fi
  bash "$INSTALL_DIR/scripts/fix-repo-permissions.sh" 2>/dev/null || \
    chown -R "$OWNER:$(id -gn "$OWNER" 2>/dev/null || echo "$OWNER")" "$INSTALL_DIR"
fi

if [[ -z "$OWNER" || "$OWNER" == "root" ]]; then
  OWNER="$(id -un)"
fi

run_git() {
  if [[ "$(id -un)" == "root" && "$OWNER" != "root" ]]; then
    sudo -u "$OWNER" -H git -c "safe.directory=${INSTALL_DIR}" -C "$INSTALL_DIR" "$@"
  else
    git -c "safe.directory=${INSTALL_DIR}" -C "$INSTALL_DIR" "$@"
  fi
}

echo "Syncing $INSTALL_DIR to origin/$BRANCH as $OWNER …"
run_git fetch origin "$BRANCH"
run_git reset --hard "origin/$BRANCH"
run_git log -1 --oneline
echo "OK. Reinstall cron: sudo bash $INSTALL_DIR/scripts/install-auto-update-cron.sh"
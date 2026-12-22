#!/usr/bin/env bash
# One-shot: fix blocked git pull on the server (local edits, dubious ownership).
# Usage: sudo LINKDESK_DIR=/opt/LinkDesk bash scripts/server-sync-main.sh
set -euo pipefail

INSTALL_DIR="${LINKDESK_DIR:-/opt/LinkDesk}"
BRANCH="${LINKDESK_BRANCH:-main}"

if [[ ! -d "$INSTALL_DIR/.git" ]]; then
  echo "Not a git repo: $INSTALL_DIR" >&2
  exit 1
fi

REPO_OWNER="$(stat -c '%U' "$INSTALL_DIR" 2>/dev/null || echo root)"
run_git() {
  if [[ "$(id -un)" == "root" && "$REPO_OWNER" != "root" ]]; then
    sudo -u "$REPO_OWNER" -H git -c "safe.directory=${INSTALL_DIR}" -C "$INSTALL_DIR" "$@"
  else
    git -c "safe.directory=${INSTALL_DIR}" -C "$INSTALL_DIR" "$@"
  fi
}

echo "Syncing $INSTALL_DIR to origin/$BRANCH as $REPO_OWNER …"
run_git fetch origin "$BRANCH"
run_git reset --hard "origin/$BRANCH"
run_git log -1 --oneline
echo "OK. Reinstall cron: sudo bash $INSTALL_DIR/scripts/install-auto-update-cron.sh"
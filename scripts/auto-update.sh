#!/usr/bin/env bash
# Pull latest main from GitHub and rebuild LinkDesk containers if the commit changed.
# Intended for cron/systemd on the server (e.g. /opt/LinkDesk).
set -euo pipefail

INSTALL_DIR="${LINKDESK_DIR:-/opt/LinkDesk}"
BRANCH="${LINKDESK_BRANCH:-main}"
LOG_FILE="${LINKDESK_AUTO_UPDATE_LOG:-/var/log/linkdesk-auto-update.log}"
COMPOSE_CMD="${LINKDESK_COMPOSE:-docker compose}"

log() {
  echo "$(date -Is) $*" | tee -a "$LOG_FILE"
}

if [[ ! -d "$INSTALL_DIR/.git" ]]; then
  log "ERROR: $INSTALL_DIR is not a git checkout"
  exit 1
fi

if ! command -v docker >/dev/null 2>&1 || ! $COMPOSE_CMD version >/dev/null 2>&1; then
  log "ERROR: docker compose not available"
  exit 1
fi

cd "$INSTALL_DIR"

mkdir -p "$(dirname "$LOG_FILE")" 2>/dev/null || true
touch "$LOG_FILE" 2>/dev/null || LOG_FILE="$INSTALL_DIR/auto-update.log"

OLD="$(git rev-parse HEAD)"
git fetch origin "$BRANCH" 2>>"$LOG_FILE" || { log "ERROR: git fetch failed"; exit 1; }

if ! git merge-base --is-ancestor HEAD "origin/$BRANCH" 2>/dev/null; then
  if ! git merge-base --is-ancestor "origin/$BRANCH" HEAD 2>/dev/null; then
    log "WARN: local branch diverged from origin/$BRANCH — skipping auto-update"
    exit 0
  fi
fi

git pull --ff-only origin "$BRANCH" >>"$LOG_FILE" 2>&1 || { log "ERROR: git pull failed"; exit 1; }

NEW="$(git rev-parse HEAD)"
if [[ "$OLD" == "$NEW" ]]; then
  log "No change (already at ${NEW:0:8})"
  exit 0
fi

log "Deploy ${OLD:0:8} → ${NEW:0:8}"
$COMPOSE_CMD up --build -d >>"$LOG_FILE" 2>&1
log "Done — $(git log -1 --oneline)"
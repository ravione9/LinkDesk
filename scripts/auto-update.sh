#!/usr/bin/env bash
# Pull latest main from GitHub and rebuild LinkDesk containers if the commit changed.
# Intended for cron/systemd on the server (e.g. /opt/LinkDesk).
set -euo pipefail

INSTALL_DIR="${LINKDESK_DIR:-/opt/LinkDesk}"
BRANCH="${LINKDESK_BRANCH:-main}"
LOG_FILE="${LINKDESK_AUTO_UPDATE_LOG:-/var/log/linkdesk-auto-update.log}"
COMPOSE_CMD="${LINKDESK_COMPOSE:-docker compose}"

if [[ ! -d "$INSTALL_DIR/.git" ]]; then
  echo "ERROR: $INSTALL_DIR is not a git checkout" >&2
  exit 1
fi

REPO_OWNER="$(stat -c '%U' "$INSTALL_DIR" 2>/dev/null || echo "")"
if [[ -z "$REPO_OWNER" || "$REPO_OWNER" == "root" ]]; then
  REPO_OWNER="${LINKDESK_DEPLOY_USER:-lenskart}"
fi
if [[ "$(id -un)" == "root" && "$REPO_OWNER" != "root" ]]; then
  if [[ ! -w "$INSTALL_DIR/.git/FETCH_HEAD" ]] 2>/dev/null || \
     [[ "$(stat -c '%U' "$INSTALL_DIR/.git" 2>/dev/null)" == "root" ]]; then
    chown -R "$REPO_OWNER:$(id -gn "$REPO_OWNER" 2>/dev/null || echo "$REPO_OWNER")" "$INSTALL_DIR"
  fi
  exec sudo -u "$REPO_OWNER" -H \
    LINKDESK_DIR="$INSTALL_DIR" \
    LINKDESK_BRANCH="$BRANCH" \
    LINKDESK_AUTO_UPDATE_LOG="$LOG_FILE" \
    LINKDESK_COMPOSE="$COMPOSE_CMD" \
    bash "$INSTALL_DIR/scripts/auto-update.sh"
fi

log() {
  echo "$(date -Is) $*" | tee -a "$LOG_FILE"
}

git_repo() {
  git -c "safe.directory=${INSTALL_DIR}" "$@"
}

if ! command -v docker >/dev/null 2>&1 || ! $COMPOSE_CMD version >/dev/null 2>&1; then
  log "ERROR: docker compose not available"
  exit 1
fi

cd "$INSTALL_DIR"

mkdir -p "$(dirname "$LOG_FILE")" 2>/dev/null || true
if ! touch "$LOG_FILE" 2>/dev/null; then
  LOG_FILE="$INSTALL_DIR/auto-update.log"
  touch "$LOG_FILE"
fi

OLD="$(git_repo rev-parse HEAD)"
git_repo fetch origin "$BRANCH" 2>>"$LOG_FILE" || { log "ERROR: git fetch failed"; exit 1; }

REMOTE="$(git_repo rev-parse "origin/$BRANCH")"
if [[ "$OLD" == "$REMOTE" ]]; then
  log "No change (already at ${REMOTE:0:8})"
  exit 0
fi

if [[ -n "$(git_repo status --porcelain)" ]]; then
  log "WARN: Resetting local changes to match origin/$BRANCH (deploy checkout)"
fi
git_repo reset --hard "origin/$BRANCH" >>"$LOG_FILE" 2>&1

NEW="$(git_repo rev-parse HEAD)"
log "Deploy ${OLD:0:8} → ${NEW:0:8}"
$COMPOSE_CMD up --build -d >>"$LOG_FILE" 2>&1
log "Done — $(git_repo log -1 --oneline)"
#!/usr/bin/env bash
# Install a cron job to run scripts/auto-update.sh.
set -euo pipefail

INSTALL_DIR="${LINKDESK_DIR:-/opt/LinkDesk}"
SCHEDULE="${LINKDESK_AUTO_UPDATE_CRON:-0 */6 * * *}"
SCRIPT="$INSTALL_DIR/scripts/auto-update.sh"
LOG_FILE="${LINKDESK_AUTO_UPDATE_LOG:-/var/log/linkdesk-auto-update.log}"

if [[ "$(id -un)" == "root" ]]; then
  _own="${LINKDESK_DEPLOY_USER:-$(stat -c '%U' "$INSTALL_DIR" 2>/dev/null)}"
  [[ -z "$_own" || "$_own" == "root" ]] && _own="${SUDO_USER:-lenskart}"
  chown -R "$_own:$(id -gn "$_own" 2>/dev/null || echo "$_own")" "$INSTALL_DIR" 2>/dev/null || true
fi
if [[ ! -x "$SCRIPT" ]]; then
  chmod +x "$INSTALL_DIR/scripts/"*.sh 2>/dev/null || chmod +x "$SCRIPT"
fi

RUN_AS="${LINKDESK_AUTO_UPDATE_USER:-}"
if [[ -z "$RUN_AS" && -d "$INSTALL_DIR" ]]; then
  RUN_AS="$(stat -c '%U' "$INSTALL_DIR" 2>/dev/null || true)"
fi
RUN_AS="${RUN_AS:-root}"

if [[ "$(id -un)" == "root" && "$RUN_AS" != "root" ]]; then
  mkdir -p "$(dirname "$LOG_FILE")"
  touch "$LOG_FILE"
  chown "$RUN_AS":"$(id -gn "$RUN_AS" 2>/dev/null || echo "$RUN_AS")" "$LOG_FILE" 2>/dev/null || \
    LOG_FILE="$INSTALL_DIR/auto-update.log"
fi

CRON_ENV="LINKDESK_DIR=$INSTALL_DIR"
if [[ "$LOG_FILE" != "/var/log/linkdesk-auto-update.log" ]]; then
  CRON_ENV="$CRON_ENV LINKDESK_AUTO_UPDATE_LOG=$LOG_FILE"
fi
CRON_CMD="cd $INSTALL_DIR && $CRON_ENV $SCRIPT"

if [[ "$(id -un)" == "root" ]]; then
  CRON_FILE="/etc/cron.d/linkdesk-auto-update"
  printf '%s %s %s\n' "$SCHEDULE" "$RUN_AS" "$CRON_CMD" > "$CRON_FILE"
  chmod 644 "$CRON_FILE"
  echo "Installed $CRON_FILE (runs as $RUN_AS)"
else
  echo "Run with sudo to install system cron, or add this line to your crontab (crontab -e):"
  echo "$SCHEDULE $CRON_CMD"
fi

echo ""
echo "Schedule: $SCHEDULE (every 6 hours by default)"
echo "Log: $LOG_FILE"
echo "Manual run: sudo LINKDESK_DIR=$INSTALL_DIR $SCRIPT"
echo "(runs git/docker as repo owner: $RUN_AS)"
#!/usr/bin/env bash
# Install a cron job to run scripts/auto-update.sh (needs sudo for /var/log on many systems).
set -euo pipefail

INSTALL_DIR="${LINKDESK_DIR:-/opt/LinkDesk}"
SCHEDULE="${LINKDESK_AUTO_UPDATE_CRON:-0 */6 * * *}"
RUN_AS="${LINKDESK_AUTO_UPDATE_USER:-root}"
SCRIPT="$INSTALL_DIR/scripts/auto-update.sh"

if [[ ! -x "$SCRIPT" ]]; then
  chmod +x "$SCRIPT"
fi

CRON_LINE="$SCHEDULE cd $INSTALL_DIR && LINKDESK_DIR=$INSTALL_DIR $SCRIPT"

if [[ "$(id -un)" == "root" ]]; then
  CRON_FILE="/etc/cron.d/linkdesk-auto-update"
  printf '%s %s %s\n' "$SCHEDULE" "$RUN_AS" "cd $INSTALL_DIR && LINKDESK_DIR=$INSTALL_DIR $SCRIPT" > "$CRON_FILE"
  chmod 644 "$CRON_FILE"
  echo "Installed $CRON_FILE"
else
  echo "Run with sudo to install system cron, or add this line to your crontab (crontab -e):"
  echo "$CRON_LINE"
fi

echo ""
echo "Schedule: $SCHEDULE (every 6 hours by default)"
echo "Log: \${LINKDESK_AUTO_UPDATE_LOG:-/var/log/linkdesk-auto-update.log}"
echo "Manual run: sudo LINKDESK_DIR=$INSTALL_DIR $SCRIPT"
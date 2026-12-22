const { pingOnce } = require('./ill-ping');
const { illDownAlertMail } = require('./ill-mail');
const smtp = require('./smtp');
const settings = require('./settings');
const { ILL_DOWN_ALERT_MS } = require('./constants');

let running = false;

async function recordPing(store, link, result) {
  const now = new Date();
  await store.insertIllPingLog({
    illLinkId: link.id,
    checkedAt: now,
    ok: result.ok ? 1 : 0,
    rttMs: result.rttMs,
    error: result.error || ''
  });
  await store.trimIllPingLog(link.id, 200);

  const patch = {
    lastPingAt: now,
    lastPingOk: result.ok ? 1 : 0,
    lastRttMs: result.rttMs,
    lastPingError: result.error || ''
  };

  if (result.ok) {
    patch.downSince = null;
    patch.alertSentAt = null;
  } else {
    if (!link.downSince) patch.downSince = now;
    const downSince = patch.downSince || link.downSince;
    const downMs = now - new Date(downSince).getTime();
    const alreadySent = link.alertSentAt && downSince
      && new Date(link.alertSentAt) >= new Date(downSince);
    if (downMs >= ILL_DOWN_ALERT_MS && !alreadySent) {
      const sent = await trySendIllAlert(store, link, downSince);
      if (sent) patch.alertSentAt = now;
    }
  }
  await store.updateIllLink(link.id, patch);
}

async function trySendIllAlert(store, link, downSince) {
  if (!(await settings.isSmtpConfigured(store))) {
    console.warn(`[ill] SMTP not configured — skip auto-alert for ${link.site}`);
    return false;
  }
  const alertMinutes = Math.round(ILL_DOWN_ALERT_MS / 60000);
  const mail = illDownAlertMail(link, { downSince, alertMinutes });
  if (!mail.to.length) {
    console.warn(`[ill] No support email for ${link.site} — skip auto-alert`);
    return false;
  }
  try {
    await smtp.sendMail(store, mail);
    console.log(`[ill] Auto-alert sent to ISP for ${link.site} (${link.isp})`);
    return true;
  } catch (err) {
    console.warn(`[ill] Auto-alert failed for ${link.site}:`, err.message || err);
    return false;
  }
}

async function runIllMonitorPass(store) {
  if (running) return;
  running = true;
  try {
    const links = await store.listIllLinksMonitored();
    for (const link of links) {
      const result = await pingOnce(link.pingHost);
      await recordPing(store, link, result);
    }
  } catch (err) {
    console.warn('[ill] Monitor pass error:', err.message || err);
  } finally {
    running = false;
  }
}

function startIllMonitor(store, intervalMs) {
  if (!intervalMs || intervalMs <= 0) {
    console.log('[boot] ILL ping monitoring disabled');
    return;
  }
  setTimeout(() => runIllMonitorPass(store), 8000);
  setInterval(() => runIllMonitorPass(store), intervalMs);
  console.log(`[boot] ILL ping every ${intervalMs / 1000}s · ISP alert after ${ILL_DOWN_ALERT_MS / 60000} min down`);
}

module.exports = { startIllMonitor, runIllMonitorPass, pingOnce, recordPing, trySendIllAlert };
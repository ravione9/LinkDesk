require('dotenv').config();
const { waitForDb, initSchema } = require('./db');
const store = require('./store');
const settings = require('./settings');
const { createApp } = require('./app');
const { sessionMiddleware } = require('./auth');

const gmailApi = require('./gmail');
const { GMAIL_POLL_MS, ILL_PING_INTERVAL_MS } = require('./constants');
const { startIllMonitor } = require('./ill-monitor');
const { startWebListenersSafe } = require('./listen');

function runGmailAutoSync() {
  return gmailApi.syncOpenComplaints(store).then((r) => {
    if (r.skipped) return;
    if (r.newReplies) {
      console.log(
        `[gmail] Auto-sync: ${r.newReplies} new ISP reply/replies across ${r.synced} open ticket(s)`
      );
    }
  }).catch((err) => console.warn('[gmail] Auto-sync error:', err.message || err));
}

(async () => {
  console.log('[boot] Waiting for MySQL…');
  await waitForDb();
  console.log('[boot] Applying schema…');
  await initSchema();
  const sessionSecret = await settings.ensureSessionSecret(store);
  const cookieSecure = await settings.getCookieSecure(store);
  if (await settings.needsSetup(store)) {
    console.log('[boot] No users yet — open the app to run first-time setup');
  }
  const app = createApp({
    store,
    sessionMw: sessionMiddleware({ sessionSecret, cookieSecure })
  });
  const tlsCfg = await settings.getTlsListenConfig(store);
  const { started: listenModes } = await startWebListenersSafe(app, tlsCfg);
  console.log(`[boot] Listening (${listenModes.join(' + ')}) on HTTP:${tlsCfg.httpPort}${tlsCfg.envBindPorts ? ' (env)' : ''}`);
  if (tlsCfg.httpsEnabled && listenModes.includes('https')) {
    console.log(`[boot] HTTPS port ${tlsCfg.httpsPort} (public/redirect ${tlsCfg.redirectHttpsPort ?? tlsCfg.httpsPort})`);
  }

  if (GMAIL_POLL_MS > 0) {
    setInterval(runGmailAutoSync, GMAIL_POLL_MS);
    console.log(`[boot] Gmail auto-sync every ${GMAIL_POLL_MS / 60000} min`);
  }
  if (ILL_PING_INTERVAL_MS > 0) startIllMonitor(store, ILL_PING_INTERVAL_MS);
})().catch((err) => {
  console.error('[fatal]', err);
  process.exit(1);
});
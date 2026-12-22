/** Default: sync open complaints from Gmail every 5 minutes. Set GMAIL_POLL_MS=0 to disable. */
const GMAIL_POLL_MS = Number(process.env.GMAIL_POLL_MS || 5 * 60 * 1000);
/** ILL ping probe interval (default 60s). Set ILL_PING_INTERVAL_MS=0 to disable monitoring. */
const ILL_PING_INTERVAL_MS = Number(process.env.ILL_PING_INTERVAL_MS || 60 * 1000);
/** Auto-email ISP after this long down (default 5 min). */
const ILL_DOWN_ALERT_MS = Number(process.env.ILL_DOWN_ALERT_MS || 5 * 60 * 1000);

module.exports = { GMAIL_POLL_MS, ILL_PING_INTERVAL_MS, ILL_DOWN_ALERT_MS };
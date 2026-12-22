const { execFile } = require('child_process');
const { promisify } = require('util');

const execFileAsync = promisify(execFile);

/** Single ICMP probe (Linux/Alpine: ping -c 1 -W 3). */
async function pingOnce(host) {
  const target = String(host || '').trim();
  if (!target) return { ok: false, rttMs: null, error: 'empty host' };
  try {
    const { stdout } = await execFileAsync('ping', ['-c', '1', '-W', '3', target], { timeout: 8000 });
    const m = String(stdout).match(/time[=<](\d+\.?\d*)\s*ms/i);
    return { ok: true, rttMs: m ? Math.round(Number(m[1])) : null, error: '' };
  } catch (err) {
    const msg = (err.stderr || err.message || 'ping failed').toString().trim().slice(0, 200);
    return { ok: false, rttMs: null, error: msg || 'unreachable' };
  }
}

module.exports = { pingOnce };
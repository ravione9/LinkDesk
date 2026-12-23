const { parseEmails, uniqueEmails } = require('./mail-util');
const { formatIst } = require('./time');

function illDownAlertMail(link, { downSince, alertMinutes = 5 } = {}) {
  const downStr = downSince ? formatIst(downSince) : 'unknown';
  const rows = [
    ['Site', link.site],
    link.address ? ['Address', link.address] : null,
    ['ISP', link.isp],
    link.accountId ? ['Account / circuit ID', link.accountId] : null,
    link.plan ? ['Plan', link.plan] : null,
    link.bandwidthMbps ? ['Bandwidth', `${link.bandwidthMbps} Mbps`] : null,
    ['Ping target', link.pingHost],
    ['Detected down since', downStr],
    ['Monitoring', `No ICMP reply for ${alertMinutes}+ minutes`],
    link.notes ? ['Note', link.notes] : null
  ].filter(Boolean);
  const subject = `ILL link down (${alertMinutes}+ min) — ${link.site} (${link.isp}${link.accountId ? ` A/c ${link.accountId}` : ''})`;
  const body = `Hi team,\n\n`
    + `Our ILL (Internet Leased Line) monitoring shows this circuit is unreachable.\n\n`
    + rows.map(([k, v]) => `${k}: ${v}`).join('\n')
    + `\n\nPlease investigate and share ETA for restoration.\n\nThanks,\nNetwork Operations`;
  const to = (link.supportEmail || '').split(/[,;\s]+/).filter(Boolean);
  const cc = uniqueEmails([
    parseEmails(link.siteEmail),
    (link.escalationEmail || '').split(/[,;\s]+/).filter(Boolean)
  ]);
  let from = null;
  if (link.mailFromEmail) {
    from = link.mailFromName
      ? { name: link.mailFromName, email: link.mailFromEmail }
      : { email: link.mailFromEmail };
  }
  return { to, cc, subject, body, from };
}

module.exports = { illDownAlertMail };
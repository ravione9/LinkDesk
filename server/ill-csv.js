const HEADER_MAP = {
  site: 'site',
  address: 'address',
  site_email: 'siteEmail',
  sm_name: 'smName',
  sm_number: 'smPhone',
  sm_phone: 'smPhone',
  isp: 'isp',
  account_id: 'accountId',
  plan: 'plan',
  bandwidth_mbps: 'bandwidthMbps',
  ping_host: 'pingHost',
  ping_target: 'pingHost',
  monitor_ip: 'pingHost',
  support_email: 'supportEmail',
  support_phone: 'supportPhone',
  escalation_email: 'escalationEmail',
  mail_from_name: 'mailFromName',
  mail_from_email: 'mailFromEmail',
  from_name: 'mailFromName',
  from_email: 'mailFromEmail',
  notes: 'notes'
};

function normHeader(h) {
  return String(h || '').trim().toLowerCase().replace(/\s+/g, '_');
}

function rowToIllLink(row) {
  const out = {};
  for (const [rawKey, val] of Object.entries(row)) {
    const key = HEADER_MAP[normHeader(rawKey)];
    if (!key || val === undefined || val === null) continue;
    const s = String(val).trim();
    if (!s) continue;
    if (key === 'bandwidthMbps') {
      const n = Number(s.replace(/[^\d.]/g, ''));
      out[key] = Number.isFinite(n) ? n : null;
    } else {
      out[key] = s;
    }
  }
  return out;
}

const EXPORT_HEADERS = [
  'site', 'address', 'site_email', 'sm_name', 'sm_number', 'isp', 'account_id', 'plan',
  'bandwidth_mbps', 'ping_host', 'support_email', 'support_phone', 'escalation_email',
  'mail_from_name', 'mail_from_email', 'notes'
];

function illToExportRow(l) {
  return {
    site: l.site || '',
    address: l.address || '',
    site_email: l.siteEmail || '',
    sm_name: l.smName || '',
    sm_number: l.smPhone || '',
    isp: l.isp || '',
    account_id: l.accountId || '',
    plan: l.plan || '',
    bandwidth_mbps: l.bandwidthMbps != null ? l.bandwidthMbps : '',
    ping_host: l.pingHost || '',
    support_email: l.supportEmail || '',
    support_phone: l.supportPhone || '',
    escalation_email: l.escalationEmail || '',
    mail_from_name: l.mailFromName || '',
    mail_from_email: l.mailFromEmail || '',
    notes: l.notes || ''
  };
}

module.exports = { rowToIllLink, EXPORT_HEADERS, illToExportRow };
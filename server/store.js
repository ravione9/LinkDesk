// MySQL data-access layer. All rows are returned in API shape (camelCase,
// dates as ISO strings / YYYY-MM-DD).
const { query } = require('./db');

const iso = (d) => (d ? new Date(d).toISOString() : null);
const SQL_DATETIME_FIELDS = new Set([
  'raisedAt', 'resolvedAt', 'gmailSyncedAt', 'lastMailAt',
  'downSince', 'alertSentAt', 'lastPingAt', 'checkedAt'
]);
function toSqlDate(value) {
  if (value == null || value === '') return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}
const day = (d) => {
  if (!d) return null;
  const dt = new Date(d);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
};

function mapUser(r) {
  return r && { id: r.id, email: r.email, name: r.name || '', role: r.role, authType: r.authType, createdAt: iso(r.createdAt) };
}
function mapCircuit(r) {
  return r && {
    id: r.id, site: r.site, address: r.address || '', siteEmail: r.siteEmail || '', smName: r.smName || '',
    smPhone: r.smPhone || '', isp: r.isp, accountId: r.accountId || '', lineId: r.lineId || '', linkType: r.linkType || '',
    plan: r.plan || '', bandwidthMbps: r.bandwidthMbps != null ? Number(r.bandwidthMbps) : null,
    ipAddress: r.ipAddress || '', monthlyCost: r.monthlyCost != null ? Number(r.monthlyCost) : null,
    renewalDate: day(r.renewalDate), supportEmail: r.supportEmail || '', supportPhone: r.supportPhone || '',
    escalationEmail: r.escalationEmail || '', notes: r.notes || '', remark: r.remark || '', downSince: iso(r.downSince),
    active: r.active == null ? true : !(r.active === 0 || r.active === false || r.active === '0')
  };
}
function mapVendor(r) {
  return r && {
    id: r.id, name: r.name, supportEmail: r.supportEmail || '', supportPhone: r.supportPhone || '',
    escalationEmail: r.escalationEmail || '', accountManager: r.accountManager || '', portalUrl: r.portalUrl || '',
    notes: r.notes || ''
  };
}
function mapIllLink(r) {
  return r && {
    id: r.id, site: r.site, address: r.address || '', siteEmail: r.siteEmail || '',
    smName: r.smName || '', smPhone: r.smPhone || '', isp: r.isp, accountId: r.accountId || '',
    plan: r.plan || '', bandwidthMbps: r.bandwidthMbps != null ? Number(r.bandwidthMbps) : null,
    pingHost: r.pingHost, supportEmail: r.supportEmail || '', supportPhone: r.supportPhone || '',
    escalationEmail: r.escalationEmail || '', mailFromName: r.mailFromName || '',
    mailFromEmail: r.mailFromEmail || '', notes: r.notes || '',
    monitoringEnabled: r.monitoringEnabled != null ? !!r.monitoringEnabled : true,
    downSince: iso(r.downSince), alertSentAt: iso(r.alertSentAt), lastPingAt: iso(r.lastPingAt),
    lastPingOk: r.lastPingOk != null ? !!r.lastPingOk : null,
    lastRttMs: r.lastRttMs != null ? Number(r.lastRttMs) : null,
    lastPingError: r.lastPingError || ''
  };
}
function mapIllPingLog(r) {
  return r && {
    id: r.id, illLinkId: r.illLinkId, checkedAt: iso(r.checkedAt),
    ok: !!r.ok, rttMs: r.rttMs != null ? Number(r.rttMs) : null, error: r.error || ''
  };
}
function mapVendorAsset(r) {
  return r && {
    id: r.id, vendorId: r.vendorId, vendorName: r.vendorName || r.vendor_name || '',
    site: r.site, address: r.address || '', siteEmail: r.siteEmail || '', smName: r.smName || '',
    smPhone: r.smPhone || '', category: r.category || 'managed_link', label: r.label || '',
    quantity: r.quantity != null ? Number(r.quantity) : 1,
    deviceBrand: r.deviceBrand || '', deviceModel: r.deviceModel || '', deviceSerial: r.deviceSerial || '',
    vendorRef: r.vendorRef || '', plan: r.plan || '',
    bandwidthMbps: r.bandwidthMbps != null ? Number(r.bandwidthMbps) : null,
    supportEmail: r.supportEmail || '', supportPhone: r.supportPhone || '',
    escalationEmail: r.escalationEmail || '', notes: r.notes || '', downSince: iso(r.downSince),
    active: r.active == null ? true : !(r.active === 0 || r.active === false || r.active === '0')
  };
}
function mapComplaint(r) {
  return r && {
    id: r.id, circuitId: r.circuitId || null, vendorAssetId: r.vendorAssetId || null, ticket: r.ticket,
    zapiumTicketId: r.zapiumTicketId || '', mailTrackId: r.mailTrackId || null,
    mailCc: r.mailCc || '', site: r.site || '', isp: r.isp || '',
    accountId: r.accountId || '', issueType: r.issueType || 'Link down',
    raisedByName: r.raisedByName || '', notes: r.notes || '',
    raisedAt: iso(r.raisedAt), status: r.status, resolvedAt: iso(r.resolvedAt),
    autoResolved: !!r.autoResolved, gmailThreadId: r.gmailThreadId || null, gmailSyncedAt: iso(r.gmailSyncedAt),
    mailStatus: r.mailStatus || 'none', lastMailAt: iso(r.lastMailAt), lastMailSnippet: r.lastMailSnippet || '',
    mailInboundCount: r.mailInboundCount != null ? Number(r.mailInboundCount) : 0,
    mailActivity: r.mailActivity || ''
  };
}
function mapMessage(r) {
  return r && {
    id: r.id, gmailMessageId: r.gmailMessageId, threadId: r.threadId || '',
    fromAddr: r.fromAddr || '', toAddr: r.toAddr || '', ccAddr: r.ccAddr || '', subject: r.subject || '',
    snippet: r.snippet || '', body: r.body || '', sentAt: iso(r.sentAt), direction: r.direction
  };
}

const USER_FIELDS = ['name', 'role', 'passwordHash'];
const CIRCUIT_FIELDS = ['site', 'address', 'siteEmail', 'smName', 'smPhone', 'isp', 'accountId', 'lineId', 'linkType', 'plan', 'bandwidthMbps', 'ipAddress', 'monthlyCost', 'renewalDate', 'supportEmail', 'supportPhone', 'escalationEmail', 'notes', 'remark', 'downSince', 'active'];
const ILL_LINK_FIELDS = ['site', 'address', 'siteEmail', 'smName', 'smPhone', 'isp', 'accountId', 'plan',
  'bandwidthMbps', 'pingHost', 'supportEmail', 'supportPhone', 'escalationEmail', 'mailFromName', 'mailFromEmail',
  'notes', 'monitoringEnabled', 'downSince', 'alertSentAt', 'lastPingAt', 'lastPingOk', 'lastRttMs', 'lastPingError'];
const VENDOR_FIELDS = ['name', 'supportEmail', 'supportPhone', 'escalationEmail', 'accountManager', 'portalUrl', 'notes'];
const VENDOR_ASSET_FIELDS = ['vendorId', 'site', 'address', 'siteEmail', 'smName', 'smPhone', 'category', 'label', 'quantity', 'deviceBrand', 'deviceModel', 'deviceSerial', 'vendorRef', 'plan', 'bandwidthMbps', 'supportEmail', 'supportPhone', 'escalationEmail', 'notes', 'downSince', 'active'];
const COMPLAINT_FIELDS = ['circuitId', 'vendorAssetId', 'ticket', 'zapiumTicketId', 'mailTrackId', 'mailCc', 'site', 'isp', 'accountId', 'issueType', 'raisedByName', 'notes', 'raisedAt', 'status', 'resolvedAt', 'autoResolved', 'gmailThreadId', 'gmailSyncedAt', 'mailStatus', 'lastMailAt', 'lastMailSnippet', 'mailInboundCount', 'mailActivity'];

const COMPLAINT_CREATE_DEFAULTS = {
  zapiumTicketId: '',
  raisedByName: '',
  mailCc: '',
  status: 'open',
  resolvedAt: null,
  autoResolved: 0,
  gmailThreadId: null,
  gmailSyncedAt: null,
  mailStatus: 'none',
  lastMailAt: null,
  lastMailSnippet: '',
  mailInboundCount: 0,
  mailActivity: ''
};

function complaintRow(c) {
  const row = { ...COMPLAINT_CREATE_DEFAULTS, ...c };
  return COMPLAINT_FIELDS.map((f) => {
    const v = row[f] === undefined ? null : row[f];
    return SQL_DATETIME_FIELDS.has(f) ? toSqlDate(v) : v;
  });
}

function setClause(patch, allowed) {
  const keys = Object.keys(patch).filter((k) => allowed.includes(k));
  if (!keys.length) return { sql: '', values: [] };
  return {
    sql: keys.map((k) => `\`${k}\` = ?`).join(', '),
    values: keys.map((k) => {
      const v = patch[k] === undefined ? null : patch[k];
      return SQL_DATETIME_FIELDS.has(k) ? toSqlDate(v) : v;
    })
  };
}

const store = {
  // users
  async countUsers() { return (await query('SELECT COUNT(*) AS n FROM users'))[0].n; },
  async listUsers() { return (await query('SELECT * FROM users ORDER BY createdAt')).map(mapUser); },
  async findUserByEmail(email) { return mapUser(await query('SELECT * FROM users WHERE email = ? LIMIT 1', [email]).then((r) => r[0])); },
  async findUserByEmailRaw(email) { return query('SELECT * FROM users WHERE email = ? LIMIT 1', [email]).then((r) => r[0] || null); },
  async getUser(id) { return mapUser(await query('SELECT * FROM users WHERE id = ? LIMIT 1', [id]).then((r) => r[0])); },
  async createUser({ email, name, passwordHash, role, authType }) {
    const res = await query('INSERT INTO users (email, name, passwordHash, role, authType) VALUES (?,?,?,?,?)',
      [email, name || '', passwordHash || null, role || 'operator', authType || 'local']);
    return this.getUser(res.insertId);
  },
  async updateUser(id, patch) {
    const { sql, values } = setClause(patch, USER_FIELDS);
    if (sql) await query(`UPDATE users SET ${sql} WHERE id = ?`, [...values, id]);
    return this.getUser(id);
  },
  async deleteUser(id) { await query('DELETE FROM users WHERE id = ?', [id]); },

  // circuits
  async dataRevision() {
    const rows = await query(`SELECT CONCAT_WS('|',
      (SELECT COUNT(*) FROM circuits),
      (SELECT IFNULL(DATE_FORMAT(MAX(updatedAt), '%Y-%m-%d %H:%i:%s'), '') FROM circuits),
      (SELECT COUNT(*) FROM vendor_assets),
      (SELECT IFNULL(DATE_FORMAT(MAX(updatedAt), '%Y-%m-%d %H:%i:%s'), '') FROM vendor_assets),
      (SELECT COUNT(*) FROM vendors),
      (SELECT IFNULL(DATE_FORMAT(MAX(updatedAt), '%Y-%m-%d %H:%i:%s'), '') FROM vendors),
      (SELECT COUNT(*) FROM complaints),
      (SELECT IFNULL(DATE_FORMAT(MAX(raisedAt), '%Y-%m-%d %H:%i:%s'), '') FROM complaints),
      (SELECT IFNULL(DATE_FORMAT(MAX(resolvedAt), '%Y-%m-%d %H:%i:%s'), '') FROM complaints),
      (SELECT IFNULL(DATE_FORMAT(MAX(lastMailAt), '%Y-%m-%d %H:%i:%s'), '') FROM complaints),
      (SELECT IFNULL(DATE_FORMAT(MAX(gmailSyncedAt), '%Y-%m-%d %H:%i:%s'), '') FROM complaints),
      (SELECT IFNULL(DATE_FORMAT(MAX(updatedAt), '%Y-%m-%d %H:%i:%s'), '') FROM complaints),
      (SELECT COUNT(*) FROM ill_links),
      (SELECT IFNULL(SUM(lastPingOk = 0), 0) FROM ill_links),
      (SELECT IFNULL(DATE_FORMAT(MAX(downSince), '%Y-%m-%d %H:%i:%s'), '') FROM ill_links),
      (SELECT IFNULL(DATE_FORMAT(MAX(alertSentAt), '%Y-%m-%d %H:%i:%s'), '') FROM ill_links)
    ) AS rev`);
    return rows[0]?.rev || '';
  },
  async listCircuits() { return (await query('SELECT * FROM circuits ORDER BY site')).map(mapCircuit); },
  async getCircuit(id) { return mapCircuit(await query('SELECT * FROM circuits WHERE id = ? LIMIT 1', [id]).then((r) => r[0])); },
  async createCircuit(c) {
    const row = { ...c };
    if (row.active === undefined || row.active === null || row.active === '') row.active = 1;
    await query(`INSERT INTO circuits (id, ${CIRCUIT_FIELDS.map((f) => `\`${f}\``).join(',')})
      VALUES (?, ${CIRCUIT_FIELDS.map(() => '?').join(',')})`,
    [row.id, ...CIRCUIT_FIELDS.map((f) => (row[f] === undefined ? null : row[f]))]);
    return this.getCircuit(c.id);
  },
  async updateCircuit(id, patch) {
    const { sql, values } = setClause(patch, CIRCUIT_FIELDS);
    if (sql) await query(`UPDATE circuits SET ${sql} WHERE id = ?`, [...values, id]);
    return this.getCircuit(id);
  },
  async deleteCircuit(id) { await query('DELETE FROM circuits WHERE id = ?', [id]); },

  // vendors
  async listVendors() { return (await query('SELECT * FROM vendors ORDER BY name')).map(mapVendor); },
  async getVendor(id) { return mapVendor(await query('SELECT * FROM vendors WHERE id = ? LIMIT 1', [id]).then((r) => r[0])); },
  async findVendorByName(name) {
    const n = String(name || '').trim();
    if (!n) return null;
    return mapVendor(await query('SELECT * FROM vendors WHERE LOWER(name) = LOWER(?) LIMIT 1', [n]).then((r) => r[0]));
  },
  async createVendor(v) {
    await query(`INSERT INTO vendors (id, ${VENDOR_FIELDS.map((f) => `\`${f}\``).join(',')})
      VALUES (?, ${VENDOR_FIELDS.map(() => '?').join(',')})`,
    [v.id, ...VENDOR_FIELDS.map((f) => (v[f] === undefined ? null : v[f]))]);
    return this.getVendor(v.id);
  },
  async updateVendor(id, patch) {
    const { sql, values } = setClause(patch, VENDOR_FIELDS);
    if (sql) await query(`UPDATE vendors SET ${sql} WHERE id = ?`, [...values, id]);
    return this.getVendor(id);
  },
  async deleteVendor(id) { await query('DELETE FROM vendors WHERE id = ?', [id]); },

  async listVendorAssets() {
    return (await query(`SELECT a.*, v.name AS vendorName FROM vendor_assets a
      INNER JOIN vendors v ON v.id = a.vendorId ORDER BY a.site, v.name`)).map(mapVendorAsset);
  },
  async getVendorAsset(id) {
    return mapVendorAsset(await query(`SELECT a.*, v.name AS vendorName FROM vendor_assets a
      INNER JOIN vendors v ON v.id = a.vendorId WHERE a.id = ? LIMIT 1`, [id]).then((r) => r[0]));
  },
  async createVendorAsset(a) {
    const row = { ...a };
    if (row.active === undefined || row.active === null || row.active === '') row.active = 1;
    await query(`INSERT INTO vendor_assets (id, ${VENDOR_ASSET_FIELDS.map((f) => `\`${f}\``).join(',')})
      VALUES (?, ${VENDOR_ASSET_FIELDS.map(() => '?').join(',')})`,
    [row.id, ...VENDOR_ASSET_FIELDS.map((f) => (row[f] === undefined ? null : row[f]))]);
    return this.getVendorAsset(a.id);
  },
  async updateVendorAsset(id, patch) {
    const { sql, values } = setClause(patch, VENDOR_ASSET_FIELDS);
    if (sql) await query(`UPDATE vendor_assets SET ${sql} WHERE id = ?`, [...values, id]);
    return this.getVendorAsset(id);
  },
  async deleteVendorAsset(id) { await query('DELETE FROM vendor_assets WHERE id = ?', [id]); },
  async openComplaintsForVendorAsset(vendorAssetId) {
    return (await query('SELECT * FROM complaints WHERE vendorAssetId = ? AND status = ?', [vendorAssetId, 'open'])).map(mapComplaint);
  },

  async listIllLinks() {
    return (await query('SELECT * FROM ill_links ORDER BY site')).map(mapIllLink);
  },
  async listIllLinksMonitored() {
    return (await query('SELECT * FROM ill_links WHERE monitoringEnabled = 1 ORDER BY site')).map(mapIllLink);
  },
  async getIllLink(id) {
    return mapIllLink(await query('SELECT * FROM ill_links WHERE id = ? LIMIT 1', [id]).then((r) => r[0]));
  },
  async createIllLink(l) {
    await query(`INSERT INTO ill_links (id, ${ILL_LINK_FIELDS.map((f) => `\`${f}\``).join(',')})
      VALUES (?, ${ILL_LINK_FIELDS.map(() => '?').join(',')})`,
    [l.id, ...ILL_LINK_FIELDS.map((f) => (l[f] === undefined ? null : l[f]))]);
    return this.getIllLink(l.id);
  },
  async updateIllLink(id, patch) {
    const { sql, values } = setClause(patch, ILL_LINK_FIELDS);
    if (sql) await query(`UPDATE ill_links SET ${sql} WHERE id = ?`, [...values, id]);
    return this.getIllLink(id);
  },
  async deleteIllLink(id) { await query('DELETE FROM ill_links WHERE id = ?', [id]); },
  async insertIllPingLog(row) {
    await query('INSERT INTO ill_ping_log (illLinkId, checkedAt, ok, rttMs, error) VALUES (?,?,?,?,?)',
      [row.illLinkId, toSqlDate(row.checkedAt), row.ok ? 1 : 0, row.rttMs, row.error || '']);
  },
  async listIllPingLog(illLinkId, limit = 50) {
    return (await query('SELECT * FROM ill_ping_log WHERE illLinkId = ? ORDER BY checkedAt DESC LIMIT ?',
      [illLinkId, Math.min(500, Math.max(1, limit))])).map(mapIllPingLog);
  },
  async trimIllPingLog(illLinkId, keep = 200) {
    await query(`DELETE FROM ill_ping_log WHERE illLinkId = ? AND id NOT IN (
      SELECT id FROM (SELECT id FROM ill_ping_log WHERE illLinkId = ? ORDER BY checkedAt DESC LIMIT ?) t
    )`, [illLinkId, illLinkId, keep]);
  },

  // complaints
  async listComplaints() { return (await query('SELECT * FROM complaints ORDER BY raisedAt DESC')).map(mapComplaint); },
  async getComplaint(id) { return mapComplaint(await query('SELECT * FROM complaints WHERE id = ? LIMIT 1', [id]).then((r) => r[0])); },
  async createComplaint(c) {
    if (!c.id) throw new Error('Complaint id is required');
    await query(`INSERT INTO complaints (id, ${COMPLAINT_FIELDS.map((f) => `\`${f}\``).join(',')})
      VALUES (?, ${COMPLAINT_FIELDS.map(() => '?').join(',')})`,
    [c.id, ...complaintRow(c)]);
    return this.getComplaint(c.id);
  },
  async updateComplaint(id, patch) {
    const { sql, values } = setClause(patch, COMPLAINT_FIELDS);
    if (sql) await query(`UPDATE complaints SET ${sql} WHERE id = ?`, [...values, id]);
    return this.getComplaint(id);
  },
  async ticketSeq(dateKey) {
    const rows = await query('SELECT ticket FROM complaints WHERE ticket LIKE ?', [`CMP-${dateKey}-%`]);
    return rows.reduce((max, r) => Math.max(max, parseInt(String(r.ticket).split('-')[2], 10) || 0), 0);
  },
  async openComplaintsForCircuit(circuitId) {
    return (await query('SELECT * FROM complaints WHERE circuitId = ? AND status = ?', [circuitId, 'open'])).map(mapComplaint);
  },
  async deleteComplaint(id) {
    await query('DELETE FROM complaints WHERE id = ?', [id]);
  },
  // mail trail
  async listMessages(complaintId) {
    return (await query('SELECT * FROM complaint_messages WHERE complaintId = ? ORDER BY sentAt', [complaintId])).map(mapMessage);
  },
  async upsertMessages(complaintId, messages) {
    for (const m of messages) {
      await query(`INSERT INTO complaint_messages
        (complaintId, gmailMessageId, threadId, fromAddr, toAddr, ccAddr, subject, snippet, body, sentAt, direction)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)
        ON DUPLICATE KEY UPDATE snippet = VALUES(snippet), body = VALUES(body), subject = VALUES(subject), sentAt = VALUES(sentAt), direction = VALUES(direction), ccAddr = VALUES(ccAddr)`,
      [complaintId, m.gmailMessageId, m.threadId || '', m.fromAddr || '', m.toAddr || '', m.ccAddr || '', m.subject || '',
        m.snippet || '', m.body || '', m.sentAt ? new Date(m.sentAt) : null, m.direction || 'inbound']);
    }
    return this.listMessages(complaintId);
  },
  async saveAttachments(complaintId, gmailMessageId, files) {
    const crypto = require('crypto');
    await query('DELETE FROM complaint_attachments WHERE complaintId = ? AND gmailMessageId = ?', [complaintId, gmailMessageId]);
    for (const f of files || []) {
      if (!f?.data?.length) continue;
      await query(`INSERT INTO complaint_attachments
        (id, complaintId, gmailMessageId, filename, mime, size, inlineFlag, contentId, data)
        VALUES (?,?,?,?,?,?,?,?,?)`,
      [crypto.randomUUID(), complaintId, gmailMessageId, f.filename, f.mime, f.data.length, f.inline ? 1 : 0, f.contentId || '', f.data]);
    }
  },
  async listAttachmentMeta(complaintId) {
    const rows = await query(`SELECT id, complaintId, gmailMessageId, filename, mime, size, inlineFlag
      FROM complaint_attachments WHERE complaintId = ? ORDER BY createdAt`, [complaintId]);
    return rows.map((r) => ({
      id: r.id, complaintId: r.complaintId, gmailMessageId: r.gmailMessageId,
      filename: r.filename, mime: r.mime, size: r.size, inline: !!r.inlineFlag
    }));
  },
  async getAttachment(id) {
    const rows = await query('SELECT * FROM complaint_attachments WHERE id = ? LIMIT 1', [id]);
    const r = rows[0];
    if (!r) return null;
    return {
      id: r.id, complaintId: r.complaintId, gmailMessageId: r.gmailMessageId,
      filename: r.filename, mime: r.mime, size: r.size, inline: !!r.inlineFlag,
      data: r.data
    };
  },

  // settings
  async getSetting(k) {
    const rows = await query('SELECT v FROM app_settings WHERE k = ? LIMIT 1', [k]);
    return rows.length ? rows[0].v : null;
  },
  async setSetting(k, v) {
    await query('INSERT INTO app_settings (k, v) VALUES (?,?) ON DUPLICATE KEY UPDATE v = VALUES(v)', [k, v]);
  }
};

module.exports = store;
module.exports.toSqlDate = toSqlDate;
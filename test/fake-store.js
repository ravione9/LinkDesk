// In-memory implementation of the store interface, for API tests.
function makeStore() {
  const db = { users: [], circuits: [], vendors: [], vendorAssets: [], illLinks: [], illPingLog: [], complaints: [], messages: [], attachments: [], settings: {} };
  let userId = 1;
  let msgId = 1;
  const clone = (o) => (o ? JSON.parse(JSON.stringify(o)) : o);
  const sortBy = (arr, key) => arr.slice().sort((a, b) => String(a[key] || '').localeCompare(String(b[key] || '')));

  return {
    _db: db,
    async countUsers() { return db.users.length; },
    async listUsers() { return clone(db.users); },
    async findUserByEmail(email) { return clone(db.users.find((u) => u.email === email) || null); },
    async findUserByEmailRaw(email) { return clone(db.users.find((u) => u.email === email) || null); },
    async getUser(id) { return clone(db.users.find((u) => u.id === Number(id)) || null); },
    async createUser(u) {
      const user = { id: userId++, name: '', role: 'operator', authType: 'local', passwordHash: null, createdAt: new Date(), ...u };
      db.users.push(user);
      return clone(user);
    },
    async updateUser(id, patch) {
      const u = db.users.find((x) => x.id === Number(id));
      if (!u) return null;
      Object.assign(u, patch);
      return clone(u);
    },
    async deleteUser(id) { db.users = db.users.filter((x) => x.id !== Number(id)); },

    async dataRevision() {
      const mark = (rows) => rows.map((r) => [r.id, r.site, r.isp, r.status, r.mailStatus, r.downSince, r.active, r.zapiumTicketId, r.updatedAt].join(',')).join(';');
      return [db.circuits.length, mark(db.circuits), db.vendorAssets.length, mark(db.vendorAssets), db.complaints.length, mark(db.complaints), db.illLinks.length].join('|');
    },
    async listCircuits() { return clone(sortBy(db.circuits, 'site')); },
    async getCircuit(id) { return clone(db.circuits.find((c) => c.id === id) || null); },
    async createCircuit(c) {
      const circuit = { accountId: '', lineId: '', linkType: 'Fiber', plan: '', bandwidthMbps: null, ipAddress: '', monthlyCost: null, remark: '',
        renewalDate: null, supportEmail: '', supportPhone: '', escalationEmail: '', notes: '', downSince: null, active: true, ...c };
      circuit.active = !(circuit.active === false || circuit.active === 0 || circuit.active === '0');
      db.circuits.push(circuit);
      return clone(circuit);
    },
    async updateCircuit(id, patch) {
      const c = db.circuits.find((x) => x.id === id);
      if (!c) return null;
      Object.assign(c, patch);
      if (patch.active !== undefined) c.active = !(patch.active === false || patch.active === 0 || patch.active === '0');
      return clone(c);
    },
    async deleteCircuit(id) { db.circuits = db.circuits.filter((x) => x.id !== id); },

    async listVendors() { return clone(sortBy(db.vendors, 'name')); },
    async getVendor(id) { return clone(db.vendors.find((v) => v.id === id) || null); },
    async findVendorByName(name) {
      const n = String(name || '').trim().toLowerCase();
      return clone(db.vendors.find((v) => String(v.name || '').trim().toLowerCase() === n) || null);
    },
    async createVendor(v) {
      const vendor = { supportEmail: '', supportPhone: '', escalationEmail: '', accountManager: '', portalUrl: '', notes: '', ...v };
      db.vendors.push(vendor);
      return clone(vendor);
    },
    async updateVendor(id, patch) {
      const v = db.vendors.find((x) => x.id === id);
      if (!v) return null;
      Object.assign(v, patch);
      return clone(v);
    },
    async deleteVendor(id) { db.vendors = db.vendors.filter((x) => x.id !== id); db.vendorAssets = db.vendorAssets.filter((a) => a.vendorId !== id); },

    async listVendorAssets() {
      return clone(db.vendorAssets.map((a) => {
        const v = db.vendors.find((x) => x.id === a.vendorId);
        return { ...a, vendorName: v ? v.name : '' };
      }).sort((a, b) => String(a.site).localeCompare(String(b.site))));
    },
    async getVendorAsset(id) {
      const a = db.vendorAssets.find((x) => x.id === id);
      if (!a) return null;
      const v = db.vendors.find((x) => x.id === a.vendorId);
      return clone({ ...a, vendorName: v ? v.name : '' });
    },
    async createVendorAsset(a) {
      const asset = {
        category: 'managed_link', label: '', quantity: 1, deviceBrand: '', deviceModel: '', deviceSerial: '',
        vendorRef: '', plan: '', bandwidthMbps: null, supportEmail: '', supportPhone: '', escalationEmail: '',
        notes: '', downSince: null, active: true, address: '', siteEmail: '', smName: '', smPhone: '', ...a
      };
      asset.active = !(asset.active === false || asset.active === 0 || asset.active === '0');
      db.vendorAssets.push(asset);
      return this.getVendorAsset(asset.id);
    },
    async updateVendorAsset(id, patch) {
      const a = db.vendorAssets.find((x) => x.id === id);
      if (!a) return null;
      Object.assign(a, patch);
      if (patch.active !== undefined) a.active = !(patch.active === false || patch.active === 0 || patch.active === '0');
      return this.getVendorAsset(id);
    },
    async deleteVendorAsset(id) { db.vendorAssets = db.vendorAssets.filter((x) => x.id !== id); },
    async openComplaintsForVendorAsset(vendorAssetId) {
      return clone(db.complaints.filter((c) => c.vendorAssetId === vendorAssetId && c.status === 'open'));
    },

    async listIllLinks() { return clone(sortBy(db.illLinks, 'site')); },
    async listIllLinksMonitored() { return clone(db.illLinks.filter((l) => l.monitoringEnabled !== false && l.monitoringEnabled !== 0)); },
    async getIllLink(id) { return clone(db.illLinks.find((l) => l.id === id) || null); },
    async createIllLink(l) {
      const link = {
        address: '', siteEmail: '', smName: '', smPhone: '', accountId: '', plan: '', bandwidthMbps: null,
        supportEmail: '', supportPhone: '', escalationEmail: '', mailFromName: '', mailFromEmail: '',
        notes: '', monitoringEnabled: true, downSince: null, alertSentAt: null, lastPingAt: null,
        lastPingOk: null, lastRttMs: null, lastPingError: '', ...l
      };
      db.illLinks.push(link);
      return clone(link);
    },
    async updateIllLink(id, patch) {
      const l = db.illLinks.find((x) => x.id === id);
      if (!l) return null;
      Object.assign(l, patch);
      return clone(l);
    },
    async deleteIllLink(id) {
      db.illLinks = db.illLinks.filter((x) => x.id !== id);
      db.illPingLog = db.illPingLog.filter((x) => x.illLinkId !== id);
    },
    async insertIllPingLog(row) {
      db.illPingLog.push({ id: db.illPingLog.length + 1, ...row });
    },
    async listIllPingLog(illLinkId, limit = 50) {
      return clone(db.illPingLog.filter((x) => x.illLinkId === illLinkId)
        .sort((a, b) => new Date(b.checkedAt) - new Date(a.checkedAt)).slice(0, limit));
    },
    async trimIllPingLog() {},

    async listComplaints() { return clone(db.complaints.slice().sort((a, b) => new Date(b.raisedAt) - new Date(a.raisedAt))); },
    async getComplaint(id) { return clone(db.complaints.find((c) => c.id === id) || null); },
    async createComplaint(c) {
      const complaint = {
        resolvedAt: null, autoResolved: 0, gmailThreadId: null, gmailSyncedAt: null,
        zapiumTicketId: '', raisedByName: '', mailTrackId: null, mailCc: '',
        mailStatus: 'none', lastMailAt: null, lastMailSnippet: '', mailInboundCount: 0, mailActivity: '',
        ...c
      };
      db.complaints.push(complaint);
      return clone(complaint);
    },
    async updateComplaint(id, patch) {
      const c = db.complaints.find((x) => x.id === id);
      if (!c) return null;
      Object.assign(c, patch);
      return clone(c);
    },
    async ticketSeq(dateKey) {
      return db.complaints.reduce((max, c) => String(c.ticket).startsWith(`CMP-${dateKey}-`)
        ? Math.max(max, parseInt(String(c.ticket).split('-')[2], 10) || 0) : max, 0);
    },
    async openComplaintsForCircuit(circuitId) {
      return clone(db.complaints.filter((c) => c.circuitId === circuitId && c.status === 'open'));
    },
    async deleteComplaint(id) {
      db.complaints = db.complaints.filter((c) => c.id !== id);
      db.messages = db.messages.filter((m) => m.complaintId !== id);
      db.attachments = db.attachments.filter((a) => a.complaintId !== id);
    },

    async listMessages(complaintId) { return clone(db.messages.filter((m) => m.complaintId === complaintId)); },
    async upsertMessages(complaintId, messages) {
      for (const m of messages) {
        const existing = db.messages.find((x) => x.complaintId === complaintId && x.gmailMessageId === m.gmailMessageId);
        if (existing) Object.assign(existing, m);
        else db.messages.push({ id: msgId++, complaintId, ...m });
      }
      return clone(db.messages.filter((x) => x.complaintId === complaintId));
    },
    async saveAttachments(complaintId, gmailMessageId, files) {
      db.attachments = db.attachments.filter((a) => !(a.complaintId === complaintId && a.gmailMessageId === gmailMessageId));
      for (const f of files || []) {
        db.attachments.push({
          id: `att-${db.attachments.length + 1}-${gmailMessageId}`.slice(0, 36),
          complaintId,
          gmailMessageId,
          filename: f.filename,
          mime: f.mime,
          size: f.data.length,
          inline: !!f.inline,
          dataB64: Buffer.from(f.data).toString('base64')
        });
      }
    },
    async listAttachmentMeta(complaintId) {
      return db.attachments.filter((a) => a.complaintId === complaintId).map((a) => ({
        id: a.id, complaintId: a.complaintId, gmailMessageId: a.gmailMessageId,
        filename: a.filename, mime: a.mime, size: a.size, inline: !!a.inline
      }));
    },
    async getAttachment(id) {
      const row = db.attachments.find((a) => a.id === id);
      if (!row) return null;
      return {
        id: row.id, complaintId: row.complaintId, gmailMessageId: row.gmailMessageId,
        filename: row.filename, mime: row.mime, size: row.size, inline: !!row.inline,
        data: Buffer.from(row.dataB64, 'base64')
      };
    },

    async getSetting(k) { return db.settings[k] ?? null; },
    async setSetting(k, v) { db.settings[k] = v; }
  };
}

module.exports = { makeStore };
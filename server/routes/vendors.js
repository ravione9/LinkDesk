const crypto = require('crypto');
const { parseActiveFlag } = require('../circuit-csv');
const { normSite } = require('../circuit-match');

const VENDOR_FIELDS = ['name', 'supportEmail', 'supportPhone', 'escalationEmail', 'accountManager', 'portalUrl', 'notes'];
const ASSET_FIELDS = ['vendorId', 'site', 'address', 'siteEmail', 'smName', 'smPhone', 'category', 'label', 'quantity',
  'deviceBrand', 'deviceModel', 'deviceSerial', 'vendorRef', 'plan', 'bandwidthMbps', 'supportEmail', 'supportPhone',
  'escalationEmail', 'notes', 'active'];
const CATEGORIES = new Set(['managed_link', 'firewall', 'wifi', 'other']);

const MAX = {
  name: 190, supportEmail: 190, supportPhone: 80, accountManager: 190, portalUrl: 512,
  site: 190, siteEmail: 4000, smName: 190, smPhone: 80, label: 190, deviceBrand: 80, deviceModel: 120,
  deviceSerial: 120, vendorRef: 120, plan: 190, supportPhone: 80, escalationEmail: 4000, supportEmail: 4000,
  address: 4000, notes: 8000
};

function pickVendor(body) {
  const out = {};
  for (const f of VENDOR_FIELDS) {
    if (body[f] === undefined) continue;
    out[f] = String(body[f] ?? '').slice(0, MAX[f] || 500);
  }
  return out;
}

function pickAsset(body) {
  const out = {};
  for (const f of ASSET_FIELDS) {
    if (body[f] === undefined) continue;
    if (f === 'bandwidthMbps') {
      out[f] = body[f] === null || body[f] === '' ? null : Number(body[f]);
    } else if (f === 'quantity') {
      out[f] = Math.max(1, Math.min(99, Number(body[f]) || 1));
    } else if (f === 'category') {
      const c = String(body[f] || 'managed_link');
      out[f] = CATEGORIES.has(c) ? c : 'other';
    } else if (f === 'active') {
      const flag = parseActiveFlag(body[f]);
      if (flag === null) continue;
      out[f] = flag;
    } else if (f === 'site') {
      out[f] = normSite(String(body[f] ?? '')).slice(0, MAX.site);
    } else {
      out[f] = String(body[f] ?? '').slice(0, MAX[f] || 500);
    }
  }
  return out;
}

function assetIdentity(a) {
  return `${normSite(a.site).toLowerCase()}|${String(a.vendorId || '').trim()}|${String(a.vendorRef || '').trim().toLowerCase()}`;
}

function downIssue(issueType) {
  const t = String(issueType || '').toLowerCase();
  return t.includes('down') || t.includes('unreachable') || t.includes('outage');
}

module.exports = function mountVendors(app, store, { requireUser, canWrite, requireRole }) {
  app.get('/api/vendors', requireUser, async (req, res) => {
    res.json({ vendors: await store.listVendors() });
  });

  app.post('/api/vendors', requireUser, canWrite, async (req, res) => {
    const data = pickVendor(req.body || {});
    if (!data.name) return res.status(400).json({ error: 'Vendor name is required' });
    const vendor = await store.createVendor({ id: crypto.randomUUID(), notes: '', ...data });
    res.status(201).json({ vendor });
  });

  app.put('/api/vendors/:id', requireUser, canWrite, async (req, res) => {
    const existing = await store.getVendor(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Vendor not found' });
    const data = pickVendor(req.body || {});
    if (data.name !== undefined && !data.name.trim()) return res.status(400).json({ error: 'Vendor name is required' });
    const vendor = await store.updateVendor(req.params.id, data);
    res.json({ vendor });
  });

  app.delete('/api/vendors/:id', requireUser, requireRole('admin'), async (req, res) => {
    const existing = await store.getVendor(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Vendor not found' });
    await store.deleteVendor(req.params.id);
    res.json({ ok: true });
  });

  app.get('/api/vendor-assets', requireUser, async (req, res) => {
    res.json({ vendorAssets: await store.listVendorAssets() });
  });

  app.post('/api/vendor-assets', requireUser, canWrite, async (req, res) => {
    const data = pickAsset(req.body || {});
    if (!data.vendorId) return res.status(400).json({ error: 'Vendor is required' });
    if (!data.site) return res.status(400).json({ error: 'Site is required' });
    const vendor = await store.getVendor(data.vendorId);
    if (!vendor) return res.status(400).json({ error: 'Vendor not found' });
    const existing = await store.listVendorAssets();
    const key = assetIdentity({ ...data, vendorId: data.vendorId });
    const clash = existing.find((a) => assetIdentity(a) === key);
    if (clash) {
      const state = clash.active === false || clash.active === 0 ? 'inactive' : 'active';
      return res.status(409).json({ error: `This vendor service already exists (${state}) for ${clash.site}. Edit that row instead of adding another.` });
    }
    const asset = await store.createVendorAsset({
      id: crypto.randomUUID(),
      category: 'managed_link',
      label: '',
      quantity: 1,
      notes: '',
      ...data
    });
    res.status(201).json({ vendorAsset: asset });
  });

  app.put('/api/vendor-assets/:id', requireUser, canWrite, async (req, res) => {
    const existing = await store.getVendorAsset(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Service not found' });
    const data = pickAsset(req.body || {});
    if (data.vendorId) {
      const vendor = await store.getVendor(data.vendorId);
      if (!vendor) return res.status(400).json({ error: 'Vendor not found' });
    }
    const next = { ...existing, ...data };
    const clash = (await store.listVendorAssets()).find((a) => a.id !== existing.id && assetIdentity(a) === assetIdentity(next));
    if (clash) {
      return res.status(409).json({ error: `Another vendor service already uses this site and contract ref (${clash.site}).` });
    }
    const vendorAsset = await store.updateVendorAsset(req.params.id, data);
    res.json({ vendorAsset });
  });

  app.delete('/api/vendor-assets/:id', requireUser, requireRole('admin'), async (req, res) => {
    const existing = await store.getVendorAsset(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Service not found' });
    const open = await store.openComplaintsForVendorAsset(existing.id);
    if (open.length) {
      return res.status(409).json({
        error: `This service has ${open.length} open complaint(s). Resolve them, or set Status to Inactive.`
      });
    }
    await store.deleteVendorAsset(req.params.id);
    res.json({ ok: true });
  });

  app.post('/api/vendor-assets/:id/restore', requireUser, canWrite, async (req, res) => {
    const asset = await store.getVendorAsset(req.params.id);
    if (!asset) return res.status(404).json({ error: 'Service not found' });
    await store.updateVendorAsset(asset.id, { downSince: null });
    const open = await store.openComplaintsForVendorAsset(asset.id);
    const now = new Date();
    for (const c of open) {
      if (downIssue(c.issueType)) {
        await store.updateComplaint(c.id, { status: 'resolved', resolvedAt: now, autoResolved: 1 });
      }
    }
    res.json({ vendorAsset: await store.getVendorAsset(asset.id) });
  });
};
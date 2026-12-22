const crypto = require('crypto');

const FIELDS = ['site', 'address', 'siteEmail', 'smName', 'smPhone', 'isp', 'accountId', 'linkType', 'plan', 'bandwidthMbps', 'ipAddress', 'monthlyCost', 'renewalDate', 'supportEmail', 'supportPhone', 'escalationEmail', 'notes'];

const MAX = {
  site: 190, isp: 190, accountId: 120, linkType: 60, plan: 190, ipAddress: 120,
  siteEmail: 190, smName: 190, smPhone: 80, supportEmail: 190, supportPhone: 80, escalationEmail: 190,
  address: 4000, notes: 8000
};

function pick(body) {
  const out = {};
  for (const f of FIELDS) {
    if (body[f] === undefined) continue;
    if (['bandwidthMbps', 'monthlyCost'].includes(f)) {
      out[f] = body[f] === null || body[f] === '' ? null : Number(body[f]);
    } else if (f === 'renewalDate') {
      out[f] = body[f] || null;
    } else {
      out[f] = String(body[f] ?? '').slice(0, MAX[f] || 500);
    }
  }
  return out;
}

function matchKey(c) {
  return `${String(c.site || '').trim().toLowerCase()}|${String(c.isp || '').trim().toLowerCase()}|${String(c.accountId || '').trim().toLowerCase()}`;
}

module.exports = function mountCircuits(app, store, { requireUser, canWrite, requireRole }) {
  app.get('/api/circuits', requireUser, async (req, res) => {
    res.json({ circuits: await store.listCircuits() });
  });

  app.get('/api/circuits/csv-template', requireUser, (req, res) => {
    const { EXPORT_HEADERS, circuitToExportRow, vendorAssetToExportRow } = require('../circuit-csv');
    const sampleIsp = circuitToExportRow({
      site: 'Store Mumbai Bandra',
      address: '123 Main Road Mumbai',
      siteEmail: 'store.mumbai@company.com',
      smName: 'Priya Sharma',
      smPhone: '919876543210',
      isp: 'Airtel',
      accountId: 'AC-10001',
      linkType: 'Fiber',
      plan: 'Business 300',
      bandwidthMbps: 300,
      ipAddress: '49.36.1.10',
      monthlyCost: 4500,
      renewalDate: '2026-12-31',
      supportEmail: 'care@isp.com',
      supportPhone: '1800-123-456',
      escalationEmail: 'nodal@isp.com',
      notes: 'Router rack 2'
    });
    const sampleVendor = vendorAssetToExportRow({
      site: 'Store Pune FC',
      address: 'FC Road Pune',
      siteEmail: 'pune.fc@company.com',
      smName: 'Amit',
      smPhone: '919999999999',
      vendorName: 'Netsol MSP',
      category: 'firewall',
      label: 'Branch FortiGate',
      quantity: 1,
      deviceBrand: 'Fortinet',
      deviceModel: 'FG-60F',
      deviceSerial: 'FG60F12345',
      vendorRef: 'NS-88421',
      plan: 'Managed FW',
      bandwidthMbps: null,
      supportEmail: '',
      supportPhone: '',
      escalationEmail: '',
      notes: 'Vendor NOC fills support email if left blank'
    });
    res.json({ headers: EXPORT_HEADERS, sample: sampleIsp, sampleVendor });
  });

  app.post('/api/circuits', requireUser, canWrite, async (req, res) => {
    const data = pick(req.body || {});
    if (!data.site || !data.isp) return res.status(400).json({ error: 'Site and ISP are required' });
    const circuit = await store.createCircuit({ id: crypto.randomUUID(), notes: '', ...data });
    res.status(201).json({ circuit });
  });

  app.put('/api/circuits/:id', requireUser, canWrite, async (req, res) => {
    const existing = await store.getCircuit(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Circuit not found' });
    const data = pick(req.body || {});
    if (data.site === '' || data.isp === '') return res.status(400).json({ error: 'Site and ISP cannot be empty' });
    res.json({ circuit: await store.updateCircuit(req.params.id, data) });
  });

  app.delete('/api/circuits/:id', requireUser, requireRole('admin'), async (req, res) => {
    await store.deleteCircuit(req.params.id);
    res.json({ ok: true });
  });

  function vendorAssetKey(a) {
    return `${String(a.site || '').trim().toLowerCase()}|${String(a.vendorId || '').trim()}|${String(a.vendorRef || '').trim().toLowerCase()}`;
  }

  app.post('/api/circuits/import', requireUser, canWrite, async (req, res) => {
    const { parseInventoryRow } = require('../circuit-csv');
    const rawRows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    if (!rawRows.length) return res.status(400).json({ error: 'No rows to import (send { rows: [ {...}, ... ] })' });
    const existing = await store.listCircuits();
    const byKey = new Map(existing.map((c) => [matchKey(c), c]));
    const vendorAssets = await store.listVendorAssets();
    const byVendorKey = new Map(vendorAssets.map((a) => [vendorAssetKey(a), a]));
    let created = 0;
    let updated = 0;
    let vendorCreated = 0;
    let vendorUpdated = 0;
    const errors = [];
    const mode = req.body?.mode === 'create_only' ? 'create_only' : 'upsert';

    for (let i = 0; i < rawRows.length; i++) {
      const parsed = parseInventoryRow(rawRows[i]);
      try {
        if (parsed.kind === 'vendor') {
          const row = parsed.data;
          if (!row.site || !row.vendorName) {
            errors.push({ row: i + 1, error: 'site and vendor_name are required for vendor rows' });
            continue;
          }
          let vendor = await store.findVendorByName(row.vendorName);
          if (!vendor) {
            vendor = await store.createVendor({
              id: crypto.randomUUID(),
              name: row.vendorName,
              supportEmail: row.supportEmail || '',
              supportPhone: row.supportPhone || '',
              escalationEmail: row.escalationEmail || '',
              notes: ''
            });
          }
          const assetPayload = {
            vendorId: vendor.id,
            site: row.site,
            address: row.address || '',
            siteEmail: row.siteEmail || '',
            smName: row.smName || '',
            smPhone: row.smPhone || '',
            category: row.category || 'managed_link',
            label: row.label || '',
            quantity: row.quantity || 1,
            deviceBrand: row.deviceBrand || '',
            deviceModel: row.deviceModel || '',
            deviceSerial: row.deviceSerial || '',
            vendorRef: row.vendorRef || '',
            plan: row.plan || '',
            bandwidthMbps: row.bandwidthMbps,
            supportEmail: row.supportEmail || '',
            supportPhone: row.supportPhone || vendor.supportPhone || '',
            escalationEmail: row.escalationEmail || vendor.escalationEmail || '',
            notes: row.notes || ''
          };
          const vkey = `${String(assetPayload.site).trim().toLowerCase()}|${vendor.id}|${String(assetPayload.vendorRef).trim().toLowerCase()}`;
          const hit = byVendorKey.get(vkey);
          if (hit && mode === 'upsert') {
            await store.updateVendorAsset(hit.id, assetPayload);
            vendorUpdated += 1;
          } else if (!hit || mode === 'create_only') {
            const asset = await store.createVendorAsset({ id: crypto.randomUUID(), ...assetPayload });
            byVendorKey.set(vendorAssetKey(asset), asset);
            vendorCreated += 1;
          } else {
            errors.push({ row: i + 1, error: 'duplicate vendor site+ref (skipped)' });
          }
          continue;
        }
        const data = pick(parsed.data);
        if (!data.site || !data.isp) {
          errors.push({ row: i + 1, error: 'site and isp are required (or use vendor_name for MSP rows)' });
          continue;
        }
        const key = matchKey(data);
        const hit = byKey.get(key);
        if (hit && mode === 'upsert') {
          await store.updateCircuit(hit.id, data);
          updated += 1;
        } else if (!hit || mode === 'create_only') {
          const circuit = await store.createCircuit({ id: crypto.randomUUID(), notes: '', ...data });
          byKey.set(matchKey(circuit), circuit);
          created += 1;
        } else {
          errors.push({ row: i + 1, error: 'duplicate site+isp+account (skipped)' });
        }
      } catch (err) {
        errors.push({ row: i + 1, error: err.message || 'import failed' });
      }
    }
    res.json({
      created, updated, vendorCreated, vendorUpdated, errors, total: rawRows.length
    });
  });

  app.post('/api/circuits/:id/restore', requireUser, canWrite, async (req, res) => {
    const circuit = await store.getCircuit(req.params.id);
    if (!circuit) return res.status(404).json({ error: 'Circuit not found' });
    await store.updateCircuit(circuit.id, { downSince: null });
    const open = await store.openComplaintsForCircuit(circuit.id);
    for (const c of open) {
      await store.updateComplaint(c.id, { status: 'resolved', resolvedAt: new Date(), autoResolved: 1 });
    }
    res.json({ ok: true, resolved: open.length });
  });
};
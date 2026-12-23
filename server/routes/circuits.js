const crypto = require('crypto');

const { parseActiveFlag } = require('../circuit-csv');

const FIELDS = ['site', 'address', 'siteEmail', 'smName', 'smPhone', 'isp', 'accountId', 'lineId', 'linkType', 'plan', 'bandwidthMbps', 'ipAddress', 'monthlyCost', 'renewalDate', 'supportEmail', 'supportPhone', 'escalationEmail', 'notes', 'remark', 'active'];

const MAX = {
  site: 190, isp: 190, accountId: 120, lineId: 120, linkType: 60, plan: 190, ipAddress: 120, remark: 2000,
  siteEmail: 4000, smName: 190, smPhone: 120, supportEmail: 4000, supportPhone: 120, escalationEmail: 4000,
  address: 4000, notes: 8000
};

/**
 * CSV upsert: update only columns that exist in the file. Blank cell clears stored value.
 * Columns omitted from the CSV header are left unchanged on existing links.
 */
function pickForImport(body, { upsert = false, fieldsInFile = null } = {}) {
  const out = pick(body);
  if (!upsert) return out;
  const inFile = fieldsInFile || new Set(Object.keys(body));
  for (const f of FIELDS) {
    if (!inFile.has(f) || !(f in body)) delete out[f];
  }
  return out;
}

function pickAssetForImport(payload, { fieldsInFile = null } = {}) {
  const keys = ['vendorId', 'site', 'address', 'siteEmail', 'smName', 'smPhone', 'category', 'label', 'quantity',
    'deviceBrand', 'deviceModel', 'deviceSerial', 'vendorRef', 'plan', 'bandwidthMbps', 'supportEmail', 'supportPhone',
    'escalationEmail', 'notes', 'active'];
  const inFile = fieldsInFile || new Set(Object.keys(payload));
  const out = { ...payload };
  for (const f of keys) {
    if (!inFile.has(f) || !(f in payload)) delete out[f];
  }
  return out;
}

const { normSite, normAccountId, matchKey, legacyMatchKey } = require('../circuit-match');

function pick(body) {
  const out = {};
  for (const f of FIELDS) {
    if (body[f] === undefined) continue;
    if (['bandwidthMbps', 'monthlyCost'].includes(f)) {
      out[f] = body[f] === null || body[f] === '' ? null : Number(body[f]);
    } else if (f === 'renewalDate') {
      out[f] = body[f] || null;
    } else if (f === 'site') {
      out[f] = normSite(String(body[f] ?? '')).slice(0, MAX.site);
    } else if (f === 'accountId') {
      out[f] = normAccountId(String(body[f] ?? '')).slice(0, MAX.accountId);
    } else if (f === 'active') {
      const flag = parseActiveFlag(body[f]);
      if (flag === null) continue;
      out[f] = flag;
    } else {
      out[f] = String(body[f] ?? '').slice(0, MAX[f] || 500);
    }
  }
  return out;
}

function findCircuitForUpsert(data, byKey, { isJunkIspCircuit }) {
  const key = matchKey(data);
  const direct = byKey.get(key);
  if (direct && !isJunkIspCircuit(direct.isp)) return direct;
  const leg = legacyMatchKey(data);
  const legacyHits = [...byKey.values()].filter((c) => (
    !isJunkIspCircuit(c.isp) && legacyMatchKey(c) === leg
  ));
  if (legacyHits.length === 1) return legacyHits[0];
  if (legacyHits.length > 1) {
    const lt = String(data.linkType || '').trim().toLowerCase();
    const typed = legacyHits.filter((c) => String(c.linkType || '').trim().toLowerCase() === lt);
    if (typed.length === 1) return typed[0];
  }
  return null;
}

function indexCircuits(list) {
  const byKey = new Map();
  for (const c of list) {
    const key = matchKey(c);
    const prev = byKey.get(key);
    const incomingLive = c.active !== false && c.active !== 0;
    const prevLive = prev && prev.active !== false && prev.active !== 0;
    if (!prev || (!prevLive && incomingLive)) byKey.set(key, c);
  }
  return byKey;
}

function identityClash(byKey, id, data) {
  const other = byKey.get(matchKey(data));
  if (other && other.id !== id) return other;
  return null;
}

function clashError(existing) {
  const state = existing.active === false || existing.active === 0 ? 'inactive' : 'active';
  return `This link already exists (${state}): ${existing.site} · ${existing.isp} · ${existing.accountId || 'no account'} · ${existing.linkType || 'link'}. Edit that row instead of adding another.`;
}

async function deleteEmailBlobCircuits(store, byKey) {
  const { isJunkIspCircuit } = require('../circuit-import-sanitize');
  let deleted = 0;
  for (const c of [...byKey.values()]) {
    if (!isJunkIspCircuit(c.isp)) continue;
    await store.deleteCircuit(c.id);
    byKey.delete(matchKey(c));
    deleted += 1;
  }
  return deleted;
}

/** Drop extra rows: same site + ISP + link type but empty account when another row has account. */
async function dedupeEmptyAccountCircuits(store, byKey) {
  const { isJunkIspCircuit } = require('../circuit-import-sanitize');
  const groups = new Map();
  for (const c of byKey.values()) {
    if (isJunkIspCircuit(c.isp)) continue;
    const gk = `${normSite(c.site).toLowerCase()}|${String(c.isp || '').trim().toLowerCase()}|${String(c.linkType || '').trim().toLowerCase()}`;
    if (!groups.has(gk)) groups.set(gk, []);
    groups.get(gk).push(c);
  }
  let deleted = 0;
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const withAcct = list.filter((c) => normAccountId(c.accountId));
    if (!withAcct.length) continue;
    for (const c of list) {
      if (normAccountId(c.accountId)) continue;
      await store.deleteCircuit(c.id);
      byKey.delete(matchKey(c));
      deleted += 1;
    }
  }
  return deleted;
}

const { dedupeShadowImportCircuits } = require('../circuit-shadow-dedupe');
const { findVendorAsset, dedupeVendorEmailAssets } = require('../vendor-asset-dedupe');
const { normSite: normSiteCode } = require('../circuit-match');

module.exports = function mountCircuits(app, store, { requireUser, canWrite, requireRole }) {
  app.get('/api/circuits', requireUser, async (req, res) => {
    res.json({ circuits: await store.listCircuits() });
  });

  app.get('/api/circuits/csv-template', requireUser, (req, res) => {
    const { EXPORT_HEADERS, circuitToExportRow, vendorAssetToExportRow } = require('../circuit-csv');
    const sampleIsp = circuitToExportRow({
      site: 'LKST1000',
      address: '',
      siteEmail: '',
      smName: '',
      smPhone: '',
      isp: 'AIRTEL',
      accountId: '7949232469',
      lineId: 'DSL445566',
      linkType: 'Broadband',
      plan: '',
      bandwidthMbps: 300,
      ipAddress: '49.36.1.10',
      monthlyCost: 4500,
      renewalDate: '2026-12-31',
      supportEmail: 'care@isp.com',
      supportPhone: '1800-123-456',
      escalationEmail: 'nodal@isp.com',
      notes: 'Router rack 2',
      remark: 'Airtel account and DSL ID are both required'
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
    const byKey = indexCircuits(await store.listCircuits());
    const clash = identityClash(byKey, null, data);
    if (clash) return res.status(409).json({ error: clashError(clash) });
    const circuit = await store.createCircuit({ id: crypto.randomUUID(), notes: '', active: 1, ...data });
    res.status(201).json({ circuit });
  });

  app.put('/api/circuits/:id', requireUser, canWrite, async (req, res) => {
    const existing = await store.getCircuit(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Circuit not found' });
    const data = pick(req.body || {});
    if (data.site === '' || data.isp === '') return res.status(400).json({ error: 'Site and ISP cannot be empty' });
    const next = { ...existing, ...data };
    const byKey = indexCircuits(await store.listCircuits());
    const clash = identityClash(byKey, existing.id, next);
    if (clash) return res.status(409).json({ error: clashError(clash) });
    res.json({ circuit: await store.updateCircuit(req.params.id, data) });
  });

  app.delete('/api/circuits/:id', requireUser, requireRole('admin'), async (req, res) => {
    const existing = await store.getCircuit(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Circuit not found' });
    const open = await store.openComplaintsForCircuit(existing.id);
    if (open.length) {
      return res.status(409).json({
        error: `This circuit has ${open.length} open complaint(s). Resolve them, or set Status to Inactive.`
      });
    }
    await store.deleteCircuit(existing.id);
    res.json({ ok: true });
  });

  /** Remove circuits created when support emails were imported as the ISP name. */
  app.post('/api/circuits/cleanup-email-isp', requireUser, canWrite, async (req, res) => {
    const existing = await store.listCircuits();
    const byKey = indexCircuits(existing);
    const junk = await deleteEmailBlobCircuits(store, byKey);
    const dupes = await dedupeEmptyAccountCircuits(store, byKey);
    const shadows = await dedupeShadowImportCircuits(store, byKey);
    const vendorDupes = await dedupeVendorEmailAssets(store);
    res.json({
      deleted: junk + dupes + shadows + vendorDupes.deleted,
      junk, dupes, shadows,
      vendorDupes: vendorDupes.deleted,
      vendorFixed: vendorDupes.fixed
    });
  });

  function vendorAssetKey(a) {
    return `${String(a.site || '').trim().toLowerCase()}|${String(a.vendorId || '').trim()}|${String(a.vendorRef || '').trim().toLowerCase()}`;
  }

  app.post('/api/circuits/import', requireUser, canWrite, async (req, res) => {
    const { parseInventoryRow, apiFieldsFromCsvHeaders } = require('../circuit-csv');
    const rawRows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    if (!rawRows.length) return res.status(400).json({ error: 'No rows to import (send { rows: [ {...}, ... ] })' });
    const existing = await store.listCircuits();
    const byKey = indexCircuits(existing);
    const vendorAssets = await store.listVendorAssets();
    const byVendorKey = new Map(vendorAssets.map((a) => [vendorAssetKey(a), a]));
    let created = 0;
    let updated = 0;
    let junkDeleted = 0;
    let vendorCreated = 0;
    let vendorUpdated = 0;
    const errors = [];
    const mode = req.body?.mode === 'create_only' ? 'create_only' : 'upsert';
    const { isJunkIspCircuit } = require('../circuit-import-sanitize');
    if (mode === 'upsert' && req.body?.cleanupEmailIsp === true) {
      junkDeleted += await deleteEmailBlobCircuits(store, byKey);
      junkDeleted += await dedupeEmptyAccountCircuits(store, byKey);
      junkDeleted += await dedupeShadowImportCircuits(store, byKey);
      const vendorDupes = await dedupeVendorEmailAssets(store);
      junkDeleted += vendorDupes.deleted;
      byVendorKey.clear();
      for (const asset of await store.listVendorAssets()) byVendorKey.set(vendorAssetKey(asset), asset);
    }
    const siteAddress = new Map();
    const noteAddress = (site, address) => {
      const key = normSiteCode(site).toLowerCase();
      const value = String(address || '').trim();
      if (key && value) siteAddress.set(key, value);
    };
    const fieldsInFile = Array.isArray(req.body?.csvColumns) && req.body.csvColumns.length
      ? apiFieldsFromCsvHeaders(req.body.csvColumns)
      : null;

    for (let i = 0; i < rawRows.length; i++) {
      const parsed = parseInventoryRow(rawRows[i]);
      try {
        if (parsed.kind === 'support_only') {
          const d = parsed.data;
          if (!d.site || !d.isp) {
            errors.push({ row: i + 1, error: 'support-only row missing site/isp after sanitize' });
            continue;
          }
          let hit = findCircuitForUpsert(
            { site: d.site, isp: d.isp, accountId: d.accountId || '', linkType: d.linkType || '' },
            byKey,
            { isJunkIspCircuit }
          );
          if (hit && mode === 'upsert') {
            const patch = pickForImport({
              site: d.site,
              isp: d.isp,
              linkType: d.linkType,
              supportEmail: d.supportEmail,
              supportPhone: d.supportPhone,
              escalationEmail: d.escalationEmail,
              siteEmail: d.siteEmail,
              bandwidthMbps: d.bandwidthMbps
            }, { upsert: true, fieldsInFile });
            byKey.delete(matchKey(hit));
            const fresh = await store.updateCircuit(hit.id, patch);
            byKey.set(matchKey(fresh), fresh);
            updated += 1;
          }
          continue;
        }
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
            category: row.category || 'managed_link',
            label: row.label || '',
            quantity: row.quantity || 1,
            vendorRef: row.vendorRef || '',
            address: row.address ?? '',
            siteEmail: row.siteEmail ?? '',
            smName: row.smName ?? '',
            smPhone: row.smPhone ?? '',
            deviceBrand: row.deviceBrand ?? '',
            deviceModel: row.deviceModel ?? '',
            deviceSerial: row.deviceSerial ?? '',
            plan: row.plan ?? '',
            bandwidthMbps: row.bandwidthMbps != null ? row.bandwidthMbps : null,
            supportEmail: row.supportEmail ?? '',
            supportPhone: row.supportPhone ?? vendor.supportPhone ?? '',
            escalationEmail: row.escalationEmail ?? vendor.escalationEmail ?? '',
            notes: row.notes ?? '',
            ...(row.active !== undefined ? { active: row.active } : {})
          };
          noteAddress(assetPayload.site, assetPayload.address);
          const hit = mode === 'upsert'
            ? findVendorAsset([...byVendorKey.values()], vendor.id, assetPayload)
            : byVendorKey.get(vendorAssetKey(assetPayload));
          if (hit && mode === 'upsert') {
            const { vendorName: _vn, ...rowPatch } = row;
            const patch = pickAssetForImport({ vendorId: vendor.id, ...rowPatch }, { fieldsInFile });
            const nextKey = vendorAssetKey({ ...hit, ...patch });
            const occupied = byVendorKey.get(nextKey);
            if (occupied && occupied.id !== hit.id) {
              errors.push({ row: i + 1, error: 'another vendor service already uses this site and contract ref' });
              continue;
            }
            byVendorKey.delete(vendorAssetKey(hit));
            const fresh = await store.updateVendorAsset(hit.id, patch);
            byVendorKey.set(vendorAssetKey(fresh), fresh);
            vendorUpdated += 1;
          } else if (!hit) {
            const asset = await store.createVendorAsset({ id: crypto.randomUUID(), active: 1, ...assetPayload });
            byVendorKey.set(vendorAssetKey(asset), asset);
            vendorCreated += 1;
          } else {
            errors.push({ row: i + 1, error: 'duplicate vendor site+ref (skipped)' });
          }
          continue;
        }
        const data = pickForImport(parsed.data, { upsert: mode === 'upsert', fieldsInFile });
        if (!data.site || !data.isp) {
          errors.push({ row: i + 1, error: 'site and isp are required (or use vendor_name for MSP rows)' });
          continue;
        }
        if (isJunkIspCircuit(data.isp)) {
          errors.push({ row: i + 1, error: 'invalid ISP (support email belongs in support_email column)' });
          continue;
        }
        let hit = mode === 'upsert'
          ? findCircuitForUpsert(data, byKey, { isJunkIspCircuit })
          : byKey.get(matchKey(data));
        if (hit && isJunkIspCircuit(hit.isp)) hit = null;
        noteAddress(data.site, data.address);
        if (hit && mode === 'upsert') {
          const next = { ...hit, ...data };
          const clash = identityClash(byKey, hit.id, next);
          if (clash) {
            errors.push({ row: i + 1, error: clashError(clash) });
            continue;
          }
          byKey.delete(matchKey(hit));
          const fresh = await store.updateCircuit(hit.id, data);
          byKey.set(matchKey(fresh), fresh);
          updated += 1;
        } else if (!hit) {
          const circuit = await store.createCircuit({ id: crypto.randomUUID(), notes: '', active: 1, ...data });
          byKey.set(matchKey(circuit), circuit);
          created += 1;
        } else {
          errors.push({ row: i + 1, error: 'duplicate link (site + ISP + account + link type) — skipped' });
        }
      } catch (err) {
        errors.push({ row: i + 1, error: err.message || 'import failed' });
      }
    }
    if (siteAddress.size) {
      const circuits = await store.listCircuits();
      for (const circuit of circuits) {
        const address = siteAddress.get(normSiteCode(circuit.site).toLowerCase());
        if (address && circuit.address !== address) await store.updateCircuit(circuit.id, { address });
      }
      const assets = await store.listVendorAssets();
      for (const asset of assets) {
        const address = siteAddress.get(normSiteCode(asset.site).toLowerCase());
        if (address && asset.address !== address) await store.updateVendorAsset(asset.id, { address });
      }
    }
    res.json({
      created, updated, junkDeleted, vendorCreated, vendorUpdated, errors, total: rawRows.length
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
const { isEmailBlob } = require('./circuit-import-sanitize');
const { normSite } = require('./circuit-match');

function isEmailVendorAsset(asset) {
  return isEmailBlob(asset?.label) || isEmailBlob(asset?.vendorRef);
}

function normToken(value) {
  return String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

/** Blank-account row that repeats the real service name, such as a second "Single link". */
function isBlankRefShadow(shadow, keeper) {
  if (String(shadow.vendorRef || '').trim()) return false;
  const label = normToken(shadow.label);
  if (!label) return true;
  return label === normToken(keeper.label) || label === normToken(keeper.vendorRef);
}

function unionEmails(primary, extra) {
  const items = [];
  const seen = new Set();
  for (const part of `${primary || ''},${extra || ''}`.split(/[,;\n]+/)) {
    const email = part.trim();
    const key = email.toLowerCase();
    if (!email || seen.has(key)) continue;
    seen.add(key);
    items.push(email);
  }
  return items.join(', ');
}

/** Prefer the real SD-WAN/service row over a row whose name is a support-email list. */
function findVendorAsset(assets, vendorId, payload) {
  const site = normSite(payload.site).toLowerCase();
  const ref = String(payload.vendorRef || '').trim().toLowerCase();
  const cat = payload.category || 'managed_link';
  const same = assets.filter((a) => normSite(a.site).toLowerCase() === site
    && String(a.vendorId) === String(vendorId)
    && String(a.category || 'managed_link') === cat);
  if (ref) {
    const exact = same.find((a) => String(a.vendorRef || '').trim().toLowerCase() === ref);
    if (exact) return exact;
  }
  const real = same.filter((a) => !isEmailVendorAsset(a) && String(a.vendorRef || '').trim());
  const emailRows = same.filter(isEmailVendorAsset);
  if (ref && real.length === 1) return real[0];
  if (!ref && real.length >= 1) return real[0];
  if (emailRows.length === 1 && real.length === 0) return emailRows[0];
  if (same.length === 1) return same[0];
  return null;
}

async function dedupeVendorEmailAssets(store) {
  const assets = await store.listVendorAssets();
  const groups = new Map();
  for (const asset of assets) {
    const key = `${normSite(asset.site).toLowerCase()}|${asset.vendorId}|${asset.category || 'managed_link'}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(asset);
  }
  let deleted = 0;
  let fixed = 0;
  const complaints = await store.listComplaints();
  async function dropAsset(row, keep) {
    for (const complaint of complaints) {
      if (complaint.vendorAssetId === row.id) {
        await store.updateComplaint(complaint.id, { vendorAssetId: keep.id });
        complaint.vendorAssetId = keep.id;
      }
    }
    await store.deleteVendorAsset(row.id);
    deleted += 1;
  }
  for (const list of groups.values()) {
    const junk = list.filter(isEmailVendorAsset);
    const real = list.filter((a) => !isEmailVendorAsset(a));
    if (junk.length && real.length) {
      const keep = real.find((a) => String(a.vendorRef || '').trim()) || real[0];
      const patch = {};
      const email = junk.map((j) => j.supportEmail || (isEmailBlob(j.label) ? j.label : j.vendorRef)).find(Boolean);
      if (!keep.supportEmail && email) patch.supportEmail = email;
      if (!keep.address) {
        const addr = junk.find((j) => j.address)?.address;
        if (addr) patch.address = addr;
      }
      if (!keep.siteEmail) {
        const mail = junk.find((j) => j.siteEmail)?.siteEmail;
        if (mail) patch.siteEmail = mail;
      }
      const mergedSupport = unionEmails(keep.supportEmail, email);
      if (mergedSupport && mergedSupport !== (keep.supportEmail || '')) patch.supportEmail = mergedSupport;
      if (Object.keys(patch).length) {
        await store.updateVendorAsset(keep.id, patch);
        Object.assign(keep, patch);
      }
      for (const row of junk) await dropAsset(row, keep);
    } else if (junk.length && !real.length) {
      for (const row of junk) {
        const email = isEmailBlob(row.label) ? row.label : row.vendorRef;
        await store.updateVendorAsset(row.id, {
          label: row.plan || 'SDWAN',
          vendorRef: isEmailBlob(row.vendorRef) ? '' : (row.vendorRef || ''),
          supportEmail: row.supportEmail || email || ''
        });
        fixed += 1;
      }
    }
    const removed = new Set(junk.filter(() => real.length).map((row) => row.id));
    const remain = list.filter((row) => !removed.has(row.id) && !isEmailVendorAsset(row));
    const keepers = remain.filter((row) => String(row.vendorRef || '').trim());
    for (const shadow of remain) {
      if (String(shadow.vendorRef || '').trim()) continue;
      const matches = keepers.filter((keeper) => isBlankRefShadow(shadow, keeper));
      if (matches.length !== 1) continue;
      const keep = matches[0];
      const patch = {};
      const mergedSupport = unionEmails(keep.supportEmail, shadow.supportEmail);
      if (mergedSupport && mergedSupport !== (keep.supportEmail || '')) patch.supportEmail = mergedSupport;
      if (!keep.address && shadow.address) patch.address = shadow.address;
      if (!keep.siteEmail && shadow.siteEmail) patch.siteEmail = shadow.siteEmail;
      if (Object.keys(patch).length) {
        await store.updateVendorAsset(keep.id, patch);
        Object.assign(keep, patch);
      }
      await dropAsset(shadow, keep);
    }
  }
  return { deleted, fixed };
}

module.exports = { isEmailVendorAsset, findVendorAsset, dedupeVendorEmailAssets };

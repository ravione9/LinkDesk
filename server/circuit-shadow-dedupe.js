/**
 * Merge duplicate circuits from PDF/4-column imports (ISP name split across columns).
 */
const { normSite, normAccountId, normLinkType, normIsp, matchKey } = require('./circuit-match');

function canonicalLinkKey(c) {
  let isp = String(c.isp || '').trim();
  let acct = normAccountId(c.accountId);
  const site = normSite(c.site).toLowerCase();
  const lt = normLinkType(c.linkType);

  if (isp.endsWith('-') && /^fisher/i.test(acct)) {
    isp = `${isp.slice(0, -1)}-Fisher`;
    acct = acct.replace(/^fisher/i, '');
  }
  if (/\bprivate$/i.test(isp) && /^limited\d+$/i.test(acct)) {
    acct = acct.replace(/^limited/i, '');
    if (!/\blimited\b/i.test(isp)) {
      isp = isp.replace(/\bPrivate$/i, 'Private Limited');
    }
  }
  if (isp.endsWith('-')) isp = isp.slice(0, -1);

  return [site, normIsp(isp), String(acct).toLowerCase(), lt].join('|');
}

function circuitRichnessScore(c) {
  let s = 0;
  if (c.supportEmail) s += 50 + Math.min(String(c.supportEmail).length, 200);
  if (c.siteEmail) s += 30;
  if (c.plan) s += 10;
  if (c.bandwidthMbps != null) s += 5;
  if (c.supportPhone) s += 5;
  if (c.escalationEmail) s += 5;
  if (String(c.isp || '').endsWith('-')) s -= 40;
  if (/^limited\d+$/i.test(String(c.accountId || ''))) s -= 30;
  if (/^fisher/i.test(String(c.accountId || ''))) s -= 30;
  return s;
}

async function dedupeShadowImportCircuits(store, byKey) {
  const buckets = new Map();
  for (const c of byKey.values()) {
    const ck = canonicalLinkKey(c);
    if (!buckets.has(ck)) buckets.set(ck, []);
    buckets.get(ck).push(c);
  }
  let deleted = 0;
  for (const list of buckets.values()) {
    if (list.length < 2) continue;
    const ranked = [...list].sort((a, b) => circuitRichnessScore(b) - circuitRichnessScore(a));
    for (let i = 1; i < ranked.length; i += 1) {
      await store.deleteCircuit(ranked[i].id);
      byKey.delete(matchKey(ranked[i]));
      deleted += 1;
    }
  }
  return deleted;
}

module.exports = { canonicalLinkKey, circuitRichnessScore, dedupeShadowImportCircuits };
/**
 * Upsert identity for one inventory link (a store may have many links).
 * Primary: normalized store code (LKST…) + ISP + account + link type.
 */

function normSite(site) {
  const t = String(site || '').trim();
  const lk = t.match(/\b(LKST\s*\d+)\b/i);
  if (lk) return lk[1].replace(/\s+/g, '').toUpperCase();
  return t;
}

function normAccountId(id) {
  let s = String(id ?? '').trim();
  if (!s || s.toUpperCase() === 'NA') return '';
  if (/^\d+\.0+$/.test(s)) s = s.replace(/\.0+$/, '');
  return s;
}

function normLinkType(linkType) {
  return String(linkType || '').trim().toLowerCase();
}

function normIsp(isp) {
  return String(isp || '').trim().toLowerCase();
}

/** Unique key for one circuit row in inventory. */
function matchKey(c) {
  return [
    normSite(c.site).toLowerCase(),
    normIsp(c.isp),
    normAccountId(c.accountId).toLowerCase(),
    normLinkType(c.linkType)
  ].join('|');
}

/** Pre–link-type key (still matches older DB rows). */
function legacyMatchKey(c) {
  return [
    normSite(c.site).toLowerCase(),
    normIsp(c.isp),
    normAccountId(c.accountId).toLowerCase()
  ].join('|');
}

module.exports = {
  normSite, normAccountId, normLinkType, normIsp, matchKey, legacyMatchKey
};
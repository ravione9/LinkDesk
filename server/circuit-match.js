/** Shared keys for circuit import upsert (site code + ISP account). */

function normSite(site) {
  const t = String(site || '').trim();
  const lk = t.match(/\b(LKST\s*\d+)\b/i);
  if (lk) return lk[1].replace(/\s+/g, '').toUpperCase();
  return t;
}

function normAccountId(id) {
  let s = String(id ?? '').trim();
  if (!s) return '';
  if (/^\d+\.0+$/.test(s)) s = s.replace(/\.0+$/, '');
  return s;
}

function matchKey(c) {
  return `${normSite(c.site).toLowerCase()}|${String(c.isp || '').trim().toLowerCase()}|${normAccountId(c.accountId).toLowerCase()}`;
}

module.exports = { normSite, normAccountId, matchKey };
function parseEmails(raw) {
  return String(raw || '')
    .split(/[,;\n]+/)
    .map((s) => s.trim().toLowerCase())
    .filter((s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s));
}

function uniqueEmails(lists) {
  const out = [];
  const seen = new Set();
  const groups = Array.isArray(lists) ? lists : [lists];
  for (const list of groups) {
    const items = typeof list === 'string' ? parseEmails(list) : (list || []);
    for (const e of items) {
      const x = String(e || '').trim().toLowerCase();
      if (!x || !x.includes('@') || seen.has(x)) continue;
      seen.add(x);
      out.push(x);
    }
  }
  return out;
}

function trackTerms(complaint) {
  const terms = [];
  if (complaint.ticket) terms.push(String(complaint.ticket));
  if (complaint.mailTrackId) terms.push(String(complaint.mailTrackId));
  return [...new Set(terms.filter(Boolean))];
}

function gmailSearchQuery(complaint) {
  const terms = trackTerms(complaint);
  if (!terms.length) return '';
  if (terms.length === 1) return `"${terms[0]}" in:anywhere`;
  return `(${terms.map((t) => `"${t}"`).join(' OR ')}) in:anywhere`;
}

module.exports = { parseEmails, uniqueEmails, trackTerms, gmailSearchQuery };
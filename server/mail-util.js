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

function freshMailText(raw) {
  const text = String(raw || '').replace(/\r\n/g, '\n').replace(/\u00a0/g, ' ');
  if (!text.trim()) return '';
  const lines = text.split('\n');
  let cut = lines.length;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    if (/^On\b.{0,400}wrote:\s*$/i.test(line)) { cut = i; break; }
    if (/^-{2,}\s*Original Message\s*-{2,}$/i.test(line) || /^Begin forwarded message:\s*$/i.test(line)) { cut = i; break; }
    if (/^From:\s+\S+/i.test(line)) {
      const next = lines.slice(i + 1, i + 6).map((l) => l.trim());
      if (next.some((l) => /^(Sent|Date|To|Subject|Cc):\s+/i.test(l))) { cut = i; break; }
    }
    if (line.startsWith('>')) {
      const ahead = lines.slice(i, i + 4).map((l) => l.trim()).filter(Boolean);
      if (ahead.filter((l) => l.startsWith('>')).length >= 2) { cut = i; break; }
    }
  }
  while (cut > 0 && !lines[cut - 1].trim()) cut -= 1;
  if (cut > 0 && cut < lines.length) {
    let j = cut - 1;
    while (j > 0 && !lines[j].trim()) j -= 1;
    const window = lines.slice(Math.max(0, j - 2), cut).join(' ').trim();
    if (/^On\b/i.test(lines[j].trim()) && /wrote:\s*$/i.test(window)) {
      cut = j;
      while (cut > 0 && !lines[cut - 1].trim()) cut -= 1;
    }
  }
  const fresh = lines.slice(0, cut).join('\n').trim();
  return fresh || text.trim();
}

function gmailSearchQuery(complaint) {
  const terms = trackTerms(complaint);
  if (!terms.length) return '';
  if (terms.length === 1) return `"${terms[0]}" in:anywhere`;
  return `(${terms.map((t) => `"${t}"`).join(' OR ')}) in:anywhere`;
}

module.exports = { parseEmails, uniqueEmails, trackTerms, gmailSearchQuery, freshMailText };
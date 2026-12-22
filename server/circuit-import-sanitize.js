/** Fix Excel rows where support emails were placed in the ISP / supplier column. */

function isEmailBlob(s) {
  const t = String(s || '').trim();
  if (!t.includes('@')) return false;
  const parts = t.split(/[,;]+/).map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return false;
  return parts.filter((p) => /@/.test(p)).length >= Math.max(1, Math.ceil(parts.length * 0.5));
}

/** ISP must not be an email (inventory uses AIRTEL, ActFibernet, …). */
function isJunkIspCircuit(isp) {
  const s = String(isp || '').trim();
  if (!s) return false;
  if (s.includes('@')) return true;
  return isEmailBlob(s);
}

function inferBrandFromText(s) {
  const t = String(s || '').toLowerCase();
  if (t.includes('airtel')) return 'AIRTEL';
  if (t.includes('actcorp') || t.includes('actfibernet') || t.includes('act corp')) return 'ActFibernet';
  if (t.includes('asianet')) return 'Asianet';
  if (t.includes('vodafone') || t.includes('vi.ent') || t.includes('@digimac')) return 'Vodafone';
  if (t.includes('hathway')) return 'HATHWAY';
  if (t.includes('netspoc')) return 'NETSPOC';
  if (t.includes('teleminds')) return 'Teleminds Solutions';
  if (t.includes('orientindia') || t.includes('athena')) return '__athena_vendor__';
  if (t.includes('star broadband') || t.includes('starbroadband')) return 'Star broadband services';
  if (t.includes('webvines')) return 'Webvines Services (OPC) Private Limited';
  if (t.includes('alliancebroadband')) return 'AllianceBroadbandServices';
  return null;
}

function normalizeIspDisplay(name) {
  const s = String(name || '').trim();
  if (!s || isEmailBlob(s)) return inferBrandFromText(s) || '';
  const u = s.toUpperCase();
  if (u === 'AIRTEL') return 'AIRTEL';
  if (u.includes('ACT') && (u.includes('FIBER') || u.includes('FIBRE'))) return 'ActFibernet';
  if (u.includes('VODAFONE')) return 'Vodafone';
  return s;
}

/**
 * @returns {'circuit'|'vendor'|'support_only'|null} kind + fields on mapped
 */
function sanitizeMappedFields(mapped) {
  if (isEmailBlob(mapped.isp)) {
    const emails = String(mapped.isp).trim();
    mapped.supportEmail = mapped.supportEmail || emails;
    const brand = inferBrandFromText(emails);
    if (brand === '__athena_vendor__') {
      mapped.vendorName = 'Athena';
      mapped.isp = '';
      return 'vendor';
    }
    if (brand) mapped.isp = brand;
    else mapped.isp = 'Unknown';
    if (!mapped.accountId && !mapped.vendorName) return 'support_only';
  } else {
    mapped.isp = normalizeIspDisplay(mapped.isp) || mapped.isp;
  }
  return null;
}

module.exports = {
  isEmailBlob, isJunkIspCircuit, inferBrandFromText, normalizeIspDisplay, sanitizeMappedFields
};
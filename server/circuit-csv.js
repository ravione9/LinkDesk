/** Normalize CSV row keys (flexible headers) to circuit API fields. */

const { sanitizeMappedFields, isEmailBlob, normalizeIspDisplay } = require('./circuit-import-sanitize');
const { normSite, normAccountId } = require('./circuit-match');

const HEADER_MAP = {
  site: 'site',
  location: 'site',
  'site name': 'site',
  address: 'address',
  'site address': 'address',
  'store address': 'address',
  'full address': 'address',
  'branch address': 'address',
  'location address': 'address',
  'store name': 'address',
  site_email: 'siteEmail',
  siteemail: 'siteEmail',
  'site email': 'siteEmail',
  'site mail id': 'siteEmail',
  sitemail: 'siteEmail',
  sm_name: 'smName',
  smname: 'smName',
  'sm name': 'smName',
  'store manager': 'smName',
  'site manager': 'smName',
  sm_number: 'smPhone',
  smnumber: 'smPhone',
  'sm number': 'smPhone',
  'sm phone': 'smPhone',
  'sm mobile': 'smPhone',
  isp: 'isp',
  account_id: 'accountId',
  accountid: 'accountId',
  'account id': 'accountId',
  'customer id': 'accountId',
  link_type: 'linkType',
  linktype: 'linkType',
  subcategory: 'linkType',
  'sub category': 'linkType',
  service_subcategory: 'linkType',
  'internet subcategory': 'linkType',
  store_code: 'site',
  'store code': 'site',
  internet_supplier: 'isp',
  'internet supplier': 'isp',
  'internet supplier name': 'isp',
  supplier: 'isp',
  internet_account_no: 'accountId',
  'internet account no': 'accountId',
  'internet account': 'accountId',
  account_no: 'accountId',
  wifi_dsl_id: 'lineId',
  wifi_id: 'lineId',
  dsl_id: 'lineId',
  'wifi id': 'lineId',
  'dsl id': 'lineId',
  'wifi / dsl id': 'lineId',
  'wifi/dsl id': 'lineId',
  'dsl no': 'lineId',
  'dsl number': 'lineId',
  plan: 'plan',
  bandwidth_mbps: 'bandwidthMbps',
  bandwidth: 'bandwidthMbps',
  speed: 'bandwidthMbps',
  'link speed': 'bandwidthMbps',
  'isp support team email id': 'supportEmail',
  'isp support team email': 'supportEmail',
  'isp support email': 'supportEmail',
  'support team email': 'supportEmail',
  'noc email': 'supportEmail',
  'isp support team phone': 'supportPhone',
  'isp support phone': 'supportPhone',
  'isp support phone number': 'supportPhone',
  'isp telephone': 'supportPhone',
  'isp contact number': 'supportPhone',
  'internet account qid': 'accountId',
  'internet account id': 'accountId',
  otherdirno: 'notes',
  'other dir no': 'notes',
  ip_address: 'ipAddress',
  ip: 'ipAddress',
  monthly_cost: 'monthlyCost',
  cost: 'monthlyCost',
  renewal_date: 'renewalDate',
  renewal: 'renewalDate',
  support_email: 'supportEmail',
  supportemail: 'supportEmail',
  support_phone: 'supportPhone',
  supportphone: 'supportPhone',
  escalation_email: 'escalationEmail',
  escalation: 'escalationEmail',
  'escalation email': 'escalationEmail',
  'escalation mail': 'escalationEmail',
  'escalation email id': 'escalationEmail',
  'escalation contacts': 'escalationEmail',
  'lenskart escalation': 'escalationEmail',
  'store escalation': 'escalationEmail',
  notes: 'notes',
  remark: 'remark',
  remarks: 'remark',
  'circuit remark': 'remark',
  vendor_name: 'vendorName',
  vendor: 'vendorName',
  msp: 'vendorName',
  service_category: 'serviceCategory',
  category: 'serviceCategory',
  service_label: 'serviceLabel',
  service: 'serviceLabel',
  link_count: 'linkCount',
  quantity: 'linkCount',
  device_brand: 'deviceBrand',
  device_model: 'deviceModel',
  device_serial: 'deviceSerial',
  vendor_ref: 'vendorRef',
  'contract ref': 'vendorRef',
  active: 'active',
  'link status': 'active',
  'circuit status': 'active'
};

function parseActiveFlag(value) {
  if (value === true || value === 1) return 1;
  if (value === false || value === 0) return 0;
  const t = String(value ?? '').trim().toLowerCase();
  if (!t) return null;
  if (['0', 'false', 'no', 'n', 'inactive', 'disabled', 'deactivated'].includes(t)) return 0;
  if (['1', 'true', 'yes', 'y', 'active', 'enabled'].includes(t)) return 1;
  return null;
}

function normHeader(h) {
  return String(h || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

const IDENTITY_KEYS = new Set(['site', 'isp', 'accountId', 'linkType', 'vendorName']);

function mapRowFields(row) {
  const out = {};
  for (const [rawKey, val] of Object.entries(row)) {
    const key = HEADER_MAP[normHeader(rawKey)];
    if (!key || val === undefined || val === null) continue;
    if (key === 'active') {
      const flag = parseActiveFlag(val);
      if (flag !== null) out.active = flag;
      continue;
    }
    const s = String(val).trim();
    if (!s) {
      if (!IDENTITY_KEYS.has(key)) out[key] = '';
      continue;
    }
    if (key === 'bandwidthMbps' || key === 'monthlyCost' || key === 'linkCount') {
      const n = Number(s.replace(/[^\d.]/g, ''));
      out[key] = Number.isFinite(n) ? n : null;
    } else if (key === 'site') {
      out[key] = normSite(s);
    } else if (key === 'accountId') {
      out[key] = normAccountId(s);
    } else {
      out[key] = s;
    }
  }
  return out;
}

function rowToCircuit(row) {
  const mapped = mapRowFields(row);
  const {
    vendorName, serviceCategory, serviceLabel, linkCount, deviceBrand, deviceModel, deviceSerial, vendorRef,
    ...circuit
  } = mapped;
  return circuit;
}

const VENDOR_CATEGORIES = new Set(['managed_link', 'firewall', 'wifi', 'other']);

function normalizeCategory(raw) {
  const t = String(raw || '').trim().toLowerCase().replace(/\s+/g, '_');
  if (VENDOR_CATEGORIES.has(t)) return t;
  if (t.includes('wifi') || t.includes('wi-fi')) return 'wifi';
  if (t.includes('firewall') || t.includes('forti') || t.includes('meraki')) return 'firewall';
  if (t.includes('sdwan') || t.includes('sd-wan')) return 'managed_link';
  if (t.includes('link') || t.includes('wan')) return 'managed_link';
  return 'managed_link';
}

function sdwanVendorFromMapped(mapped) {
  const lt = String(mapped.linkType || mapped.serviceCategory || '');
  const m = lt.match(/sdwan[-\s]+(\w+)/i);
  if (m) {
    const brand = m[1];
    if (/athena/i.test(brand)) return 'Athena';
    if (/airtel/i.test(brand)) return 'Airtel SDWAN';
    return `${brand} SDWAN`;
  }
  const isp = String(mapped.isp || '').trim();
  if (/^athena/i.test(isp)) return 'Athena';
  if (/airtel/i.test(isp)) return 'Airtel SDWAN';
  return isp || 'SDWAN Vendor';
}

function peelEmailIdentity(mapped) {
  if (isEmailBlob(mapped.serviceLabel)) {
    mapped.supportEmail = mapped.supportEmail || mapped.serviceLabel;
    mapped.serviceLabel = '';
  }
  if (isEmailBlob(mapped.vendorRef)) {
    mapped.supportEmail = mapped.supportEmail || mapped.vendorRef;
    mapped.vendorRef = '';
  }
  if (isEmailBlob(mapped.accountId)) {
    mapped.supportEmail = mapped.supportEmail || mapped.accountId;
    mapped.accountId = '';
  }
}

/** CSV row → { kind: 'circuit'|'vendor', data } */
function parseInventoryRow(row) {
  const mapped = mapRowFields(row);
  const special = sanitizeMappedFields(mapped);
  if (special === 'support_only') {
    return {
      kind: 'support_only',
      data: {
        site: mapped.site || '',
        linkType: mapped.linkType || '',
        isp: mapped.isp || '',
        supportEmail: mapped.supportEmail || '',
        supportPhone: mapped.supportPhone || '',
        escalationEmail: mapped.escalationEmail || '',
        siteEmail: mapped.siteEmail || '',
        accountId: mapped.accountId || '',
        bandwidthMbps: mapped.bandwidthMbps != null ? mapped.bandwidthMbps : null
      }
    };
  }
  peelEmailIdentity(mapped);
  if (!mapped.vendorName && /sdwan/i.test(String(mapped.linkType || ''))) {
    mapped.vendorName = sdwanVendorFromMapped(mapped);
    if (!mapped.serviceLabel) {
      mapped.serviceLabel = mapped.accountId || mapped.plan || 'SDWAN';
    }
    if (!mapped.vendorRef && mapped.accountId) mapped.vendorRef = mapped.accountId;
  }
  const vendorName = mapped.vendorName;
  if (vendorName) {
    const optional = ['address', 'siteEmail', 'smName', 'smPhone', 'deviceBrand', 'deviceModel', 'deviceSerial',
      'plan', 'bandwidthMbps', 'supportEmail', 'supportPhone', 'escalationEmail', 'notes', 'active'];
    const sdwan = /sdwan/i.test(String(mapped.linkType || mapped.plan || ''));
    const label = mapped.serviceLabel || mapped.accountId || (sdwan ? (mapped.plan || 'SDWAN') : '');
    const data = {
      vendorName,
      site: mapped.site || '',
      category: normalizeCategory(mapped.serviceCategory || (sdwan ? 'managed_link' : '')),
      label: isEmailBlob(label) ? (mapped.plan || 'SDWAN') : label,
      quantity: mapped.linkCount != null ? mapped.linkCount : 1,
      vendorRef: mapped.vendorRef || mapped.accountId || ''
    };
    for (const k of optional) if (k in mapped) data[k] = mapped[k];
    return { kind: 'vendor', data };
  }
  const {
    vendorName: _vn,
    serviceCategory: _sc,
    serviceLabel: _sl,
    linkCount: _lc,
    deviceBrand: _db,
    deviceModel: _dm,
    deviceSerial: _ds,
    vendorRef: _vr,
    ...circuit
  } = mapped;
  if (isEmailBlob(circuit.isp)) {
    return {
      kind: 'support_only',
      data: {
        site: circuit.site || '',
        linkType: circuit.linkType || '',
        isp: normalizeIspDisplay(circuit.isp) || 'Unknown',
        supportEmail: circuit.supportEmail || circuit.isp,
        supportPhone: circuit.supportPhone || '',
        bandwidthMbps: circuit.bandwidthMbps != null ? circuit.bandwidthMbps : null
      }
    };
  }
  return { kind: 'circuit', data: circuit };
}

const EXPORT_HEADERS = [
  'site', 'address', 'site_email', 'sm_name', 'sm_number', 'isp', 'account_id', 'wifi_dsl_id', 'link_type',
  'plan', 'bandwidth_mbps', 'ip_address', 'monthly_cost', 'renewal_date',
  'support_email', 'support_phone', 'escalation_email', 'notes', 'remark',
  'vendor_name', 'service_category', 'service_label', 'link_count', 'device_brand', 'device_model',
  'device_serial', 'vendor_ref', 'active'
];

function circuitToExportRow(c) {
  return {
    site: c.site || '',
    address: c.address || '',
    site_email: c.siteEmail || '',
    sm_name: c.smName || '',
    sm_number: c.smPhone || '',
    isp: c.isp || '',
    account_id: c.accountId || '',
    wifi_dsl_id: c.lineId || '',
    link_type: c.linkType || '',
    plan: c.plan || '',
    bandwidth_mbps: c.bandwidthMbps != null ? c.bandwidthMbps : '',
    ip_address: c.ipAddress || '',
    monthly_cost: c.monthlyCost != null ? c.monthlyCost : '',
    renewal_date: c.renewalDate || '',
    support_email: c.supportEmail || '',
    support_phone: c.supportPhone || '',
    escalation_email: c.escalationEmail || '',
    notes: c.notes || '',
    remark: c.remark || '',
    vendor_name: '',
    service_category: '',
    service_label: '',
    link_count: '',
    device_brand: '',
    device_model: '',
    device_serial: '',
    vendor_ref: '',
    active: c.active === false || c.active === 0 ? '0' : '1'
  };
}

function vendorAssetToExportRow(a) {
  const base = circuitToExportRow({
    site: a.site,
    address: a.address,
    siteEmail: a.siteEmail,
    smName: a.smName,
    smPhone: a.smPhone,
    isp: '',
    accountId: '',
    linkType: '',
    plan: a.plan,
    bandwidthMbps: a.bandwidthMbps,
    ipAddress: '',
    monthlyCost: null,
    renewalDate: null,
    supportEmail: a.supportEmail,
    supportPhone: a.supportPhone,
    escalationEmail: a.escalationEmail,
    notes: a.notes,
    active: a.active
  });
  return {
    ...base,
    vendor_name: a.vendorName || '',
    service_category: a.category || 'managed_link',
    service_label: a.label || '',
    link_count: a.quantity != null ? a.quantity : 1,
    device_brand: a.deviceBrand || '',
    device_model: a.deviceModel || '',
    device_serial: a.deviceSerial || '',
    vendor_ref: a.vendorRef || ''
  };
}

function exportRowValues(obj) {
  return EXPORT_HEADERS.map((h) => obj[h] ?? '');
}

function apiFieldsFromCsvHeaders(headers) {
  const fields = new Set();
  for (const h of headers) {
    const key = HEADER_MAP[normHeader(h)];
    if (key) fields.add(key);
  }
  return fields;
}

module.exports = {
  rowToCircuit, parseInventoryRow, EXPORT_HEADERS, circuitToExportRow, vendorAssetToExportRow, parseActiveFlag,
  exportRowValues, HEADER_MAP, apiFieldsFromCsvHeaders
};
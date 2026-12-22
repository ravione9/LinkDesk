const { parseEmails, uniqueEmails } = require('./mail-util');

const TEMPLATES = {
  link_down: {
    key: 'link_down',
    label: 'Internet down',
    issueType: 'Link down',
    subjectPrefix: 'Internet down',
    opening: 'Our internet link is down. Requesting urgent restoration.',
    closing: 'Please share an update and the expected restoration time.',
    timeLabel: 'Down since'
  },
  slow_speed: {
    key: 'slow_speed',
    label: 'Internet speed slow',
    issueType: 'Slow speed',
    subjectPrefix: 'Slow internet speed',
    opening: 'We are experiencing significantly degraded internet speeds on this link (well below the subscribed plan).',
    closing: 'Please investigate line quality, utilization, and routing, and share expected resolution time.',
    timeLabel: 'Issue reported since'
  },
  frequent_drops: {
    key: 'frequent_drops',
    label: 'Frequent disconnections',
    issueType: 'Frequent drops',
    subjectPrefix: 'Intermittent / frequent link drops',
    opening: 'Our internet link is dropping frequently and impacting business operations.',
    closing: 'Please check stability on the last mile and share your findings and ETA for a fix.',
    timeLabel: 'Issue since'
  },
  routing: {
    key: 'routing',
    label: 'IP / routing issue',
    issueType: 'IP / routing issue',
    subjectPrefix: 'IP / routing issue',
    opening: 'We are facing an IP addressing or routing problem on this circuit.',
    closing: 'Please verify WAN IP, BGP/static routes, and DNS reachability from your side.',
    timeLabel: 'Issue since'
  },
  other: {
    key: 'other',
    label: 'General ISP issue',
    issueType: 'Other',
    subjectPrefix: 'Service issue',
    opening: 'We are reporting a service issue on this internet link.',
    closing: 'Please investigate and advise on next steps and expected resolution time.',
    timeLabel: 'Raised at'
  }
};

function listTemplates() {
  return Object.values(TEMPLATES).map((t) => ({ key: t.key, label: t.label, issueType: t.issueType }));
}

function normalizeText(s) {
  return String(s || '').trim().toLowerCase();
}

function resolveTemplateKey(issueType, explicitKey) {
  if (explicitKey && TEMPLATES[explicitKey]) return explicitKey;
  const t = normalizeText(issueType);
  for (const tpl of Object.values(TEMPLATES)) {
    if (tpl.match) {
      if (tpl.match.some((m) => t.includes(m))) return tpl.key;
    }
    if (normalizeText(tpl.issueType) === t) return tpl.key;
    if (normalizeText(tpl.label) === t) return tpl.key;
  }
  if (t.includes('slow')) return 'slow_speed';
  if (t.includes('drop')) return 'frequent_drops';
  if (t.includes('route') || t.includes('ip')) return 'routing';
  if (t.includes('down')) return 'link_down';
  return 'other';
}

const ASSET_CATEGORY_LABEL = {
  managed_link: 'Managed WAN link(s)',
  firewall: 'Managed firewall',
  wifi: 'Managed Wi-Fi',
  other: 'Third-party service'
};

function effectiveSupport(asset, vendor) {
  return (asset?.supportEmail || vendor?.supportEmail || '').split(/[,;\s]+/).filter(Boolean);
}

function mailFor(complaint, circuit, { defaultCc = [], templateKey, vendorAsset = null, vendor = null } = {}) {
  const key = resolveTemplateKey(complaint?.issueType, templateKey);
  const tpl = TEMPLATES[key] || TEMPLATES.other;
  const isVendor = !!(vendorAsset || complaint?.vendorAssetId);
  const planLine = isVendor
    ? [vendorAsset?.plan, vendorAsset?.bandwidthMbps ? `${vendorAsset.bandwidthMbps} Mbps` : null].filter(Boolean).join(' · ')
    : [circuit?.plan, circuit?.bandwidthMbps ? `${circuit.bandwidthMbps} Mbps` : null, circuit?.linkType]
      .filter(Boolean).join(' · ');
  const contact = isVendor ? (vendorAsset || {}) : (circuit || {});
  const track = complaint.mailTrackId || '';
  const raised = new Date(complaint.raisedAt).toUTCString();
  const deviceLine = isVendor && (vendorAsset?.deviceBrand || vendorAsset?.deviceModel)
    ? [[vendorAsset.deviceBrand, vendorAsset.deviceModel].filter(Boolean).join(' '), vendorAsset.deviceSerial ? `S/N ${vendorAsset.deviceSerial}` : null].filter(Boolean).join(' · ')
    : '';
  const rows = [
    ['Site', complaint.site],
    contact.address ? ['Address', contact.address] : null,
    contact.siteEmail ? ['Site email', contact.siteEmail] : null,
    contact.smName ? ['Site manager', contact.smName] : null,
    contact.smPhone ? ['SM contact', contact.smPhone] : null,
    [isVendor ? 'Vendor' : 'ISP', complaint.isp],
    isVendor && vendorAsset?.category ? ['Service type', ASSET_CATEGORY_LABEL[vendorAsset.category] || vendorAsset.category] : null,
    isVendor && vendorAsset?.label ? ['Service name', vendorAsset.label] : null,
    isVendor && vendorAsset?.quantity > 1 ? ['Quantity / links', String(vendorAsset.quantity)] : null,
    deviceLine ? ['Device', deviceLine] : null,
    complaint.accountId ? ['Vendor ref / ID', complaint.accountId] : null,
    planLine ? ['Plan', planLine] : null,
    !isVendor && circuit?.ipAddress ? ['Static IP', circuit.ipAddress] : null,
    ['Issue type', tpl.label],
    [tpl.timeLabel, raised],
    ['Our ticket ref', complaint.ticket],
    track ? ['LinkDesk track ID', track] : null,
    complaint.notes ? ['Note', complaint.notes] : null
  ].filter(Boolean);
  const acct = complaint.accountId ? `, A/c ${complaint.accountId}` : '';
  const trackSub = track ? ` | ${track}` : '';
  const party = isVendor ? 'vendor service' : 'internet link';
  const opening = isVendor
    ? `We are reporting an issue with a ${party} managed by your team.`
    : tpl.opening;
  const subjectPrefix = isVendor ? (tpl.label || 'Service issue') : tpl.subjectPrefix;
  const subject = `${subjectPrefix} — ${complaint.site} (${complaint.isp}${acct}) [${complaint.ticket}${trackSub}]`;
  const body = `Hi team,\n\n${opening}\n\n`
    + rows.map(([k, v]) => `${k}: ${v}`).join('\n')
    + (track ? `\n\n---\nLinkDesk-Track-ID: ${track}\n` : '\n')
    + `\n${tpl.closing}\n\nThanks,\nNetwork Ops`;
  const savedCc = parseEmails(complaint.mailCc);
  const cc = uniqueEmails([
    parseEmails(contact.siteEmail),
    (contact.escalationEmail || '').split(/[,;\s]+/).filter(Boolean),
    savedCc,
    defaultCc
  ]);
  const to = isVendor
    ? effectiveSupport(vendorAsset, vendor)
    : (circuit?.supportEmail || '').split(/[,;\s]+/).filter(Boolean);
  return {
    templateKey: key,
    templateLabel: tpl.label,
    issueType: tpl.issueType,
    to,
    cc,
    subject,
    body,
    templates: listTemplates()
  };
}

module.exports = { mailFor, listTemplates, resolveTemplateKey, TEMPLATES };
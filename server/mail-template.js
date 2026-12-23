const { parseEmails, uniqueEmails } = require('./mail-util');
const { formatIst } = require('./time');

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

function initialMailAlreadySent(complaint) {
  const st = complaint?.mailStatus || 'none';
  if (st === 'awaiting_isp' || st === 'isp_replied') return true;
  return String(complaint?.mailActivity || '').includes('Sent via SMTP');
}

function shouldSuggestReply(complaint) {
  return initialMailAlreadySent(complaint);
}

function replySubject(subject) {
  const s = String(subject || '').trim();
  if (/^re:\s/i.test(s)) return s;
  return `Re: ${s}`;
}

function followUpBody(complaint, sender) {
  const track = complaint.mailTrackId || '';
  const sig = (sender?.name || sender?.email || 'Network Ops').trim();
  let note = '';
  if (complaint.mailStatus === 'isp_replied' && complaint.lastMailSnippet) {
    note = `\n\nRegarding your last update: "${String(complaint.lastMailSnippet).slice(0, 240)}"\n`;
  }
  return `Hi team,\n\nFollowing up on ticket ${complaint.ticket}${track ? ` (${track})` : ''} for ${complaint.site} — ${complaint.isp}.${note}\n`
    + 'Please share the current status and expected resolution time.\n\n'
    + `Thanks,\n${sig}`;
}

function mailFor(complaint, circuit, {
  defaultCc = [], templateKey, vendorAsset = null, vendor = null, sender = null, replyMode
} = {}) {
  const key = resolveTemplateKey(complaint?.issueType, templateKey);
  const tpl = TEMPLATES[key] || TEMPLATES.other;
  const isVendor = !!(vendorAsset || complaint?.vendorAssetId);
  const planLine = isVendor
    ? [vendorAsset?.plan, vendorAsset?.bandwidthMbps ? `${vendorAsset.bandwidthMbps} Mbps` : null].filter(Boolean).join(' · ')
    : [circuit?.plan, circuit?.bandwidthMbps ? `${circuit.bandwidthMbps} Mbps` : null, circuit?.linkType]
      .filter(Boolean).join(' · ');
  const contact = isVendor ? (vendorAsset || {}) : (circuit || {});
  const track = complaint.mailTrackId || '';
  const raised = formatIst(complaint.raisedAt);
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
    complaint.accountId ? [isVendor ? 'Vendor ref / ID' : 'Account / Customer ID', complaint.accountId] : null,
    !isVendor && circuit?.lineId ? ['WiFi / DSL ID', circuit.lineId] : null,
    !isVendor && circuit?.remark ? ['Remark', circuit.remark] : null,
    planLine ? ['Plan', planLine] : null,
    !isVendor && circuit?.ipAddress ? ['Static IP', circuit.ipAddress] : null,
    ['Issue type', tpl.label],
    [tpl.timeLabel, raised],
    ['Our ticket ref', complaint.ticket],
    complaint.notes ? ['Note', complaint.notes] : null
  ].filter(Boolean);
  const acct = complaint.accountId ? `, A/c ${complaint.accountId}` : '';
  const lineBit = !isVendor && circuit?.lineId ? `, WiFi/DSL ${circuit.lineId}` : '';
  const trackSub = track ? ` | ${track}` : '';
  const party = isVendor ? 'vendor service' : 'internet link';
  const opening = isVendor
    ? `We are reporting an issue with a ${party} managed by your team.`
    : tpl.opening;
  const subjectPrefix = isVendor ? (tpl.label || 'Service issue') : tpl.subjectPrefix;
  const subject = `${subjectPrefix} — ${complaint.site} (${complaint.isp}${acct}${lineBit}) [${complaint.ticket}${trackSub}]`;
  const body = `Hi team,\n\n${opening}\n\n`
    + rows.map(([k, v]) => `${k}: ${v}`).join('\n')
    + (track ? `\n\n---\nLinkDesk-Track-ID: ${track}\n` : '\n')
    + `\n${tpl.closing}\n\nThanks,\nNetwork Ops`;
  const cc = buildComplaintCcList({ complaint, contact, vendor, defaultCc });
  const to = isVendor
    ? effectiveSupport(vendorAsset, vendor)
    : (circuit?.supportEmail || '').split(/[,;\s]+/).filter(Boolean);
  const useReply = replyMode === true || (replyMode !== false && shouldSuggestReply(complaint));
  const outSubject = useReply ? replySubject(subject) : subject;
  const outBody = useReply ? followUpBody(complaint, sender) : body;
  return {
    templateKey: key,
    templateLabel: useReply ? 'Follow-up (same thread)' : tpl.label,
    issueType: tpl.issueType,
    to,
    cc,
    subject: outSubject,
    body: outBody,
    isReply: useReply,
    fromName: sender?.name || '',
    fromEmail: sender?.email || '',
    templates: listTemplates()
  };
}

/** CC for first ISP mail: site contact, link + vendor escalation, saved CC, SMTP defaults. */
function buildComplaintCcList({ complaint, contact, vendor, defaultCc = [] }) {
  const savedCc = parseEmails(complaint?.mailCc);
  return uniqueEmails([
    parseEmails(contact?.siteEmail),
    parseEmails(contact?.escalationEmail),
    parseEmails(vendor?.escalationEmail),
    savedCc,
    defaultCc
  ]);
}

function initialMailCcForLink({ circuit, vendorAsset, vendor, defaultCc = [] }) {
  const contact = vendorAsset || circuit || {};
  return buildComplaintCcList({
    complaint: { mailCc: '' },
    contact,
    vendor: vendor || null,
    defaultCc
  }).join(', ');
}

module.exports = {
  mailFor, listTemplates, resolveTemplateKey, TEMPLATES,
  initialMailAlreadySent, shouldSuggestReply, replySubject, followUpBody,
  buildComplaintCcList, initialMailCcForLink
};
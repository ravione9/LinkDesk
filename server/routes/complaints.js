const crypto = require('crypto');
const settings = require('../settings');
const { initialMailCcForLink } = require('../mail-template');
const { istDateKey } = require('../time');

function ticketFor(dateKey, seq) {
  return `CMP-${dateKey}-${String(seq).padStart(2, '0')}`;
}

function raisedByName(user) {
  const name = String(user?.name || '').trim();
  if (name) return name.slice(0, 190);
  return String(user?.email || '').trim().slice(0, 190);
}

module.exports = function mountComplaints(app, store, { requireUser, canWrite, requireRole }) {
  app.get('/api/complaints', requireUser, async (req, res) => {
    res.json({ complaints: await store.listComplaints() });
  });

  function isDownIssue(issueType) {
    const t = String(issueType || '').toLowerCase();
    return t.includes('down') || t.includes('unreachable') || t.includes('outage');
  }

  app.post('/api/complaints', requireUser, canWrite, async (req, res) => {
    const { circuitId, vendorAssetId, issueType, notes } = req.body || {};
    const issue = String(issueType || 'Link down').slice(0, 80);
    const now = new Date();
    const dateKey = istDateKey(now);
    const seq = (await store.ticketSeq(dateKey)) + 1;
    const mailTrackId = `LD-${crypto.randomBytes(4).toString('hex')}`;
    let complaint;
    const defaultCc = await settings.getDefaultCcList(store);
    if (vendorAssetId) {
      const asset = await store.getVendorAsset(vendorAssetId);
      if (!asset) return res.status(400).json({ error: 'Third-party service not found' });
      if (asset.active === false || asset.active === 0) {
        return res.status(400).json({ error: 'This service is inactive. Set it to Active before logging a complaint.' });
      }
      const vendor = await store.getVendor(asset.vendorId);
      complaint = {
        id: crypto.randomUUID(),
        circuitId: null,
        vendorAssetId: asset.id,
        ticket: ticketFor(dateKey, seq),
        mailTrackId,
        mailCc: initialMailCcForLink({ vendorAsset: asset, vendor, defaultCc }),
        site: asset.site,
        isp: asset.vendorName || 'Vendor',
        accountId: asset.vendorRef || '',
        issueType: issue,
        raisedByName: raisedByName(req.user),
        notes: String(notes || '').slice(0, 5000),
        raisedAt: now,
        status: 'open',
        resolvedAt: null,
        autoResolved: 0
      };
      const created = await store.createComplaint(complaint);
      if (isDownIssue(issue) && !asset.downSince) {
        await store.updateVendorAsset(asset.id, { downSince: now });
      }
      return res.status(201).json({ complaint: created });
    }
    const circuit = await store.getCircuit(circuitId);
    if (!circuit) return res.status(400).json({ error: 'Circuit not found' });
    if (circuit.active === false || circuit.active === 0) {
      return res.status(400).json({ error: 'This circuit is inactive. Set it to Active before logging a complaint.' });
    }
    const ispVendor = circuit.isp ? await store.findVendorByName(circuit.isp) : null;
    complaint = {
      id: crypto.randomUUID(),
      circuitId: circuit.id,
      vendorAssetId: null,
      ticket: ticketFor(dateKey, seq),
      mailTrackId,
      mailCc: initialMailCcForLink({ circuit, vendor: ispVendor, defaultCc }),
      site: circuit.site,
      isp: circuit.isp,
      accountId: circuit.accountId || '',
      issueType: issue,
      raisedByName: raisedByName(req.user),
      notes: String(notes || '').slice(0, 5000),
      raisedAt: now,
      status: 'open',
      resolvedAt: null,
      autoResolved: 0
    };
    const created = await store.createComplaint(complaint);
    if (isDownIssue(issue) && !circuit.downSince) {
      await store.updateCircuit(circuit.id, { downSince: now });
    }
    res.status(201).json({ complaint: created });
  });

  app.patch('/api/complaints/:id', requireUser, canWrite, async (req, res) => {
    const existing = await store.getComplaint(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Complaint not found' });
    const patch = {};
    if (req.body?.notes !== undefined) patch.notes = String(req.body.notes).slice(0, 5000);
    if (req.body?.zapiumTicketId !== undefined) patch.zapiumTicketId = String(req.body.zapiumTicketId).trim().slice(0, 80);
    if (req.body?.mailCc !== undefined) patch.mailCc = String(req.body.mailCc).slice(0, 4000);
    if (req.body?.issueType !== undefined) patch.issueType = String(req.body.issueType).slice(0, 80);
    if (req.body?.status !== undefined) {
      if (!['open', 'resolved'].includes(req.body.status)) return res.status(400).json({ error: 'Invalid status' });
      patch.status = req.body.status;
      patch.resolvedAt = req.body.status === 'resolved' ? new Date() : null;
      if (req.body.status === 'open') patch.autoResolved = 0;
    }
    const complaint = await store.updateComplaint(req.params.id, patch);
    if (patch.status === 'resolved' && complaint.circuitId) {
      const open = await store.openComplaintsForCircuit(complaint.circuitId);
      if (!open.length) await store.updateCircuit(complaint.circuitId, { downSince: null });
    }
    if (patch.status === 'resolved' && complaint.vendorAssetId) {
      const open = await store.openComplaintsForVendorAsset(complaint.vendorAssetId);
      if (!open.length) await store.updateVendorAsset(complaint.vendorAssetId, { downSince: null });
    }
    res.json({ complaint });
  });

  app.get('/api/complaints/:id/messages', requireUser, async (req, res) => {
    const complaint = await store.getComplaint(req.params.id);
    if (!complaint) return res.status(404).json({ error: 'Complaint not found' });
    let messages = await store.listMessages(req.params.id);
    const { initialMailAlreadySent, mailFor, resolveTemplateKey } = require('../mail-template');
    const { trackTerms } = require('../mail-util');
    const settings = require('../settings');
    const hasRealInitial = messages.some((m) => {
      const subject = String(m.subject || '').trim();
      if (/^re:\s/i.test(subject)) return false;
      if (/^(smtp-|draft-|initial-)/.test(String(m.gmailMessageId || ''))) return false;
      return trackTerms(complaint).some((t) => subject.includes(t));
    });
    if (initialMailAlreadySent(complaint) && !hasRealInitial && !messages.some((m) => m.direction === 'outbound')) {
      const circuit = complaint.circuitId ? await store.getCircuit(complaint.circuitId) : null;
      const vendorAsset = complaint.vendorAssetId ? await store.getVendorAsset(complaint.vendorAssetId) : null;
      const vendor = vendorAsset
        ? await store.getVendor(vendorAsset.vendorId)
        : (circuit?.isp ? await store.findVendorByName(circuit.isp) : null);
      const defaultCc = await settings.getDefaultCcList(store);
      const fromMatch = String(complaint.mailActivity || '').match(/from\s+([^\s,]+@[^\s,]+)/i);
      const sender = { name: '', email: fromMatch ? fromMatch[1] : '' };
      const sent = mailFor(complaint, circuit, {
        defaultCc,
        templateKey: resolveTemplateKey(complaint.issueType),
        vendorAsset,
        vendor,
        sender,
        replyMode: false
      });
      messages = await store.upsertMessages(complaint.id, [{
        gmailMessageId: `initial-${complaint.id}`.slice(0, 64),
        fromAddr: sender.email || 'LinkDesk',
        toAddr: (sent.to || []).join(', '),
        ccAddr: (sent.cc || []).join(', '),
        subject: sent.subject,
        snippet: String(sent.body || '').replace(/\s+/g, ' ').slice(0, 240),
        body: sent.body,
        sentAt: complaint.lastMailAt || complaint.raisedAt,
        direction: 'outbound'
      }]);
    }
    const { freshMailText } = require('../mail-util');
    const { annotateMessages } = require('../mail-files');
    const shown = await annotateMessages(store, complaint.id, messages.map((m) => ({
      ...m,
      body: freshMailText(m.body),
      snippet: freshMailText(m.snippet)
    })));
    res.json({ messages: shown });
  });

  app.get('/api/complaints/:id/attachments/:attachmentId', requireUser, async (req, res) => {
    const row = await store.getAttachment(req.params.attachmentId);
    if (!row || row.complaintId !== req.params.id) return res.status(404).json({ error: 'Attachment not found' });
    res.setHeader('Content-Type', row.mime || 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename="${String(row.filename || 'file').replace(/"/g, '')}"`);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.send(row.data);
  });

  app.delete('/api/complaints/:id', requireUser, canWrite, async (req, res) => {
    const existing = await store.getComplaint(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Complaint not found' });
    const { initialMailAlreadySent } = require('../mail-template');
    if (req.user?.role !== 'admin' && initialMailAlreadySent(existing)) {
      return res.status(403).json({ error: 'Only an admin can delete a complaint after mail was sent' });
    }
    await store.deleteComplaint(req.params.id);
    if (existing.status === 'open' && existing.circuitId) {
      const open = await store.openComplaintsForCircuit(existing.circuitId);
      if (!open.length) await store.updateCircuit(existing.circuitId, { downSince: null });
    }
    if (existing.status === 'open' && existing.vendorAssetId) {
      const open = await store.openComplaintsForVendorAsset(existing.vendorAssetId);
      if (!open.length) await store.updateVendorAsset(existing.vendorAssetId, { downSince: null });
    }
    res.json({ ok: true });
  });
};
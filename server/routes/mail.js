const { mailFor, listTemplates, resolveTemplateKey } = require('../mail-template');
const smtp = require('../smtp');
const settings = require('../settings');
const gmailApi = require('../gmail');
const { parseEmails, uniqueEmails } = require('../mail-util');

function activityLine(text) {
  return `[${new Date().toISOString().replace('T', ' ').slice(0, 16)} UTC] ${text}`;
}

module.exports = function mountMail(app, store, { requireUser, canWrite }) {
  app.get('/api/mail/status', requireUser, async (req, res) => {
    const smtpCfg = await settings.getSmtpConfig(store);
    res.json({
      configured: await settings.isSmtpConfigured(store),
      fromEmail: smtpCfg.fromEmail || null,
      host: smtpCfg.host || null,
      defaultCc: await settings.getDefaultCcList(store),
      ccDirectory: await settings.getCcDirectory(store)
    });
  });

  app.get('/api/mail/templates', requireUser, (req, res) => {
    res.json({ templates: listTemplates() });
  });

  app.get('/api/mail/defaults/:complaintId', requireUser, async (req, res) => {
    const complaint = await store.getComplaint(req.params.complaintId);
    if (!complaint) return res.status(404).json({ error: 'Complaint not found' });
    const circuit = complaint.circuitId ? await store.getCircuit(complaint.circuitId) : null;
    const vendorAsset = complaint.vendorAssetId ? await store.getVendorAsset(complaint.vendorAssetId) : null;
    const vendor = vendorAsset ? await store.getVendor(vendorAsset.vendorId) : null;
    const defaultCc = await settings.getDefaultCcList(store);
    const templateKey = resolveTemplateKey(complaint.issueType, req.query.template);
    const sender = { name: req.user?.name || '', email: req.user?.email || '' };
    const replyMode = req.query.reply === '0' ? false : (req.query.reply === '1' ? true : undefined);
    const defaults = mailFor(complaint, circuit, { defaultCc, templateKey, vendorAsset, vendor, sender, replyMode });
    res.json(defaults);
  });

  app.post('/api/mail/send', requireUser, canWrite, async (req, res) => {
    const complaint = await store.getComplaint(req.body?.complaintId);
    if (!complaint) return res.status(404).json({ error: 'Complaint not found' });
    const circuit = complaint.circuitId ? await store.getCircuit(complaint.circuitId) : null;
    const vendorAsset = complaint.vendorAssetId ? await store.getVendorAsset(complaint.vendorAssetId) : null;
    const vendor = vendorAsset ? await store.getVendor(vendorAsset.vendorId) : null;
    const defaultCc = await settings.getDefaultCcList(store);
    const sender = { name: req.user?.name || '', email: req.user?.email || '' };
    const templateKey = resolveTemplateKey(complaint.issueType, req.body?.templateKey);
    const replyMode = req.body?.replyMode === false ? false : (req.body?.replyMode === true ? true : undefined);
    const defaults = mailFor(complaint, circuit, { defaultCc, templateKey, vendorAsset, vendor, sender, replyMode });
    const to = req.body?.to ? parseEmails(req.body.to) : defaults.to;
    const cc = uniqueEmails([
      defaults.cc,
      parseEmails(req.body?.cc),
      parseEmails(complaint.mailCc)
    ]);
    const subject = String(req.body?.subject || defaults.subject).trim();
    const body = String(req.body?.body ?? defaults.body);
    if (!subject) return res.status(400).json({ error: 'Subject is required' });
    if (!to.length) return res.status(400).json({ error: 'At least one To address is required' });

    const ops = await settings.getOpsConfig(store);
    let bcc = [];
    if (ops.bccGmailOnSend) {
      bcc = uniqueEmails((await gmailApi.listMailboxes(store)).map((b) => b.email));
    }
    const from = sender.email ? { name: sender.name || sender.email, email: sender.email } : undefined;
    const sent = await smtp.sendComplaintMail(store, { to, cc, bcc, subject, body, from });
    const ccSaved = cc.join(', ');
    const activity = String(complaint.mailActivity || '').trim();
    const fromNote = sender.email ? ` from ${sender.email}` : '';
    const line = activityLine(
      `Sent via SMTP${fromNote} to ${to.join(', ')}${cc.length ? ` (cc: ${cc.join(', ')})` : ''}${bcc.length ? ` (bcc Gmail: ${bcc.join(', ')})` : ''} · ${complaint.ticket} · ${complaint.mailTrackId || ''}`
    );
    await store.updateComplaint(complaint.id, {
      mailStatus: 'awaiting_isp',
      mailCc: ccSaved,
      lastMailAt: new Date(),
      mailActivity: activity ? `${activity}\n${line}` : line
    });
    res.json({ ok: true, messageId: sent.messageId, to, cc, from: sender.email || null });
  });
};
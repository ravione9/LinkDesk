const {
  mailFor, listTemplates, resolveTemplateKey, buildComplaintCcList, initialMailAlreadySent
} = require('../mail-template');
const smtp = require('../smtp');
const settings = require('../settings');
const gmailApi = require('../gmail');
const { parseEmails, uniqueEmails, freshMailText } = require('../mail-util');
const { formatIst } = require('../time');
const { parseOutgoingAttachments } = require('../mail-files');

function activityLine(text) {
  return `[${formatIst(new Date())}] ${text}`;
}

async function vendorForComplaint(store, { circuit, vendorAsset, vendor }) {
  if (vendor) return vendor;
  if (vendorAsset?.vendorId) return store.getVendor(vendorAsset.vendorId);
  if (circuit?.isp) return store.findVendorByName(circuit.isp);
  return null;
}

async function configuredSender(store) {
  const smtpCfg = await settings.getSmtpConfig(store);
  const name = String(smtpCfg.fromName || '').trim();
  const smtpFrom = String(smtpCfg.fromEmail || '').trim();
  if (smtpFrom) return { name, email: smtpFrom };
  const boxes = await gmailApi.listMailboxes(store);
  return { name, email: String(boxes[0]?.email || '').trim() };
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
    const vendor = await vendorForComplaint(store, { circuit, vendorAsset });
    const defaultCc = await settings.getDefaultCcList(store);
    const templateKey = resolveTemplateKey(complaint.issueType, req.query.template);
    const sender = await configuredSender(store);
    let replyMode = req.query.reply === '0' ? false : (req.query.reply === '1' ? true : undefined);
    if (initialMailAlreadySent(complaint)) {
      if (req.query.reply === '0') {
        return res.status(400).json({ error: 'Initial ISP report was already sent. Use follow-up in the same thread (Re: subject).' });
      }
      replyMode = true;
    }
    const defaults = mailFor(complaint, circuit, { defaultCc, templateKey, vendorAsset, vendor, sender, replyMode });
    res.json({ ...defaults, composePhase: initialMailAlreadySent(complaint) ? 'followup' : 'initial' });
  });

  app.post('/api/mail/send', requireUser, canWrite, async (req, res) => {
    const complaint = await store.getComplaint(req.body?.complaintId);
    if (!complaint) return res.status(404).json({ error: 'Complaint not found' });
    const circuit = complaint.circuitId ? await store.getCircuit(complaint.circuitId) : null;
    const vendorAsset = complaint.vendorAssetId ? await store.getVendorAsset(complaint.vendorAssetId) : null;
    const vendor = await vendorForComplaint(store, { circuit, vendorAsset });
    const defaultCc = await settings.getDefaultCcList(store);
    const sender = await configuredSender(store);
    const templateKey = resolveTemplateKey(complaint.issueType, req.body?.templateKey);
    let replyMode = req.body?.replyMode === false ? false : (req.body?.replyMode === true ? true : undefined);
    const alreadySent = initialMailAlreadySent(complaint);
    if (alreadySent) replyMode = true;
    const defaults = mailFor(complaint, circuit, { defaultCc, templateKey, vendorAsset, vendor, sender, replyMode });
    const to = req.body?.to ? parseEmails(req.body.to) : defaults.to;
    const contact = vendorAsset || circuit || {};
    const cc = uniqueEmails([
      buildComplaintCcList({ complaint, contact, vendor, defaultCc }),
      defaults.cc,
      parseEmails(req.body?.cc),
      parseEmails(complaint.mailCc)
    ]);
    let subject = String(req.body?.subject || defaults.subject).trim();
    let body = String(req.body?.body ?? defaults.body);
    if (alreadySent) {
      subject = defaults.subject;
      if (!/^re:\s/i.test(subject)) subject = defaults.subject;
      const custom = String(req.body?.body ?? '').trim();
      const looksInitial = /Our ticket ref:|LinkDesk-Track-ID:/i.test(custom);
      body = looksInitial ? defaults.body : (custom || defaults.body);
    }
    body = freshMailText(body);
    let attachments = [];
    try { attachments = parseOutgoingAttachments(req.body?.attachments); }
    catch (err) { return res.status(400).json({ error: err.message }); }
    if (!subject) return res.status(400).json({ error: 'Subject is required' });
    if (!to.length) return res.status(400).json({ error: 'At least one To address is required' });

    const ops = await settings.getOpsConfig(store);
    let bcc = [];
    if (ops.bccGmailOnSend) {
      bcc = uniqueEmails([(await gmailApi.listMailboxes(store)).map((b) => b.email)]);
    }
    const sent = await smtp.sendComplaintMail(store, { to, cc, bcc, subject, body, attachments });
    const fromAddr = sender.email
      ? (sender.name ? `${sender.name} <${sender.email}>` : sender.email)
      : 'LinkDesk';
    const storedId = `smtp-${String(sent.messageId || Date.now()).replace(/[<>]/g, '').slice(0, 48)}`;
    await store.upsertMessages(complaint.id, [{
      gmailMessageId: storedId,
      fromAddr,
      toAddr: to.join(', '),
      ccAddr: cc.join(', '),
      subject,
      snippet: body.replace(/\s+/g, ' ').slice(0, 240),
      body,
      sentAt: new Date(),
      direction: 'outbound'
    }]);
    if (attachments.length) await store.saveAttachments(complaint.id, storedId, attachments);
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
    res.json({ ok: true, via: 'smtp', messageId: sent.messageId, to, cc, from: sender.email || null });
  });

  app.post('/api/mail/gmail-draft', requireUser, canWrite, async (req, res) => {
    const complaint = await store.getComplaint(req.body?.complaintId);
    if (!complaint) return res.status(404).json({ error: 'Complaint not found' });
    if (!(await gmailApi.listMailboxes(store)).length) {
      return res.status(400).json({ error: 'Gmail is not connected' });
    }
    const circuit = complaint.circuitId ? await store.getCircuit(complaint.circuitId) : null;
    const vendorAsset = complaint.vendorAssetId ? await store.getVendorAsset(complaint.vendorAssetId) : null;
    const vendor = await vendorForComplaint(store, { circuit, vendorAsset });
    const defaultCc = await settings.getDefaultCcList(store);
    const sender = await configuredSender(store);
    const templateKey = resolveTemplateKey(complaint.issueType, req.body?.templateKey);
    let replyMode = req.body?.replyMode === false ? false : (req.body?.replyMode === true ? true : undefined);
    const alreadySent = initialMailAlreadySent(complaint);
    if (alreadySent) replyMode = true;
    const defaults = mailFor(complaint, circuit, { defaultCc, templateKey, vendorAsset, vendor, sender, replyMode });
    const to = req.body?.to ? parseEmails(req.body.to) : defaults.to;
    const contact = vendorAsset || circuit || {};
    const cc = uniqueEmails([
      buildComplaintCcList({ complaint, contact, vendor, defaultCc }),
      defaults.cc,
      parseEmails(req.body?.cc),
      parseEmails(complaint.mailCc)
    ]);
    let subject = String(req.body?.subject || defaults.subject).trim();
    let body = String(req.body?.body ?? defaults.body);
    if (alreadySent) {
      subject = defaults.subject;
      const custom = String(req.body?.body ?? '').trim();
      const looksInitial = /Our ticket ref:|LinkDesk-Track-ID:/i.test(custom);
      body = looksInitial ? defaults.body : (custom || defaults.body);
    }
    body = freshMailText(body);
    let attachments = [];
    try { attachments = parseOutgoingAttachments(req.body?.attachments); }
    catch (err) { return res.status(400).json({ error: err.message }); }
    if (!subject) return res.status(400).json({ error: 'Subject is required' });
    if (!to.length) return res.status(400).json({ error: 'At least one To address is required' });

    const mailboxEmail = sender.email || req.body?.fromMailbox;
    const draft = await gmailApi.createDraft(store, {
      to, cc, subject, body, from: sender.email ? sender : { email: mailboxEmail }, attachments
    }, { mailboxEmail });
    const draftFrom = sender.email
      ? (sender.name ? `${sender.name} <${sender.email}>` : sender.email)
      : (draft.mailbox || 'Gmail');
    const draftStoredId = `draft-${draft.draftId || Date.now()}`.slice(0, 64);
    await store.upsertMessages(complaint.id, [{
      gmailMessageId: draftStoredId,
      fromAddr: draftFrom,
      toAddr: to.join(', '),
      ccAddr: cc.join(', '),
      subject,
      snippet: body.replace(/\s+/g, ' ').slice(0, 240),
      body,
      sentAt: new Date(),
      direction: 'outbound'
    }]);
    if (attachments.length) await store.saveAttachments(complaint.id, draftStoredId, attachments);

    const ccSaved = cc.join(', ');
    const activity = String(complaint.mailActivity || '').trim();
    const line = activityLine(
      `Gmail draft created in ${draft.mailbox} to ${to.join(', ')}${cc.length ? ` (cc: ${cc.join(', ')})` : ''} · ${complaint.ticket} · ${complaint.mailTrackId || ''}`
    );
    await store.updateComplaint(complaint.id, {
      mailStatus: 'awaiting_isp',
      mailCc: ccSaved,
      lastMailAt: new Date(),
      mailActivity: activity ? `${activity}\n${line}` : line
    });
    res.json({
      ok: true,
      via: 'gmail_draft',
      draftId: draft.draftId,
      mailbox: draft.mailbox,
      to,
      cc,
      openUrl: 'https://mail.google.com/mail/u/0/#drafts'
    });
  });
};
const gmailApi = require('../gmail');
const settings = require('../settings');
const { GMAIL_POLL_MS } = require('../constants');

module.exports = function mountGmail(app, store, { requireUser, canWrite, requireRole }) {
  app.get('/api/gmail/status', requireUser, async (req, res) => {
    const boxes = await gmailApi.listMailboxes(store);
    const gmail = await settings.gmailAdminView(store, await settings.getBaseUrl(store));
    res.json({
      configured: gmail.configured,
      connected: boxes.length > 0,
      authMode: gmail.authMode,
      email: boxes[0]?.email || (await store.getSetting('gmailEmail')) || null,
      mailboxes: boxes.map((b) => b.email),
      redirectUri: gmail.redirectUri,
      serviceAccountEmail: gmail.serviceAccountEmail || null,
      delegationClientId: gmail.delegationClientId || null,
      autoSyncIntervalMs: GMAIL_POLL_MS > 0 ? GMAIL_POLL_MS : null
    });
  });

  app.get('/api/gmail/auth-url', requireUser, requireRole('admin'), async (req, res) => {
    if (!(await settings.isGmailConfigured(store))) {
      return res.status(400).json({ error: 'Configure Gmail API credentials in Integrations first' });
    }
    try {
      res.json({ url: await gmailApi.authUrl(store, 'linkdesk') });
    } catch (err) {
      res.status(400).json({ error: err.message || 'Cannot start OAuth' });
    }
  });

  app.get('/api/gmail/callback', requireUser, requireRole('admin'), async (req, res) => {
    try {
      const { google } = require('googleapis');
      const tokens = await gmailApi.exchangeCode(store, req.query.code);
      const cfg = await settings.getGmailConfig(store);
      const baseUrl = await settings.getBaseUrl(store);
      const client = new google.auth.OAuth2(cfg.clientId, cfg.clientSecret, settings.gmailRedirectUri(baseUrl));
      client.setCredentials(tokens);
      const gmail = google.gmail({ version: 'v1', auth: client });
      const profile = await gmail.users.getProfile({ userId: 'me' });
      await gmailApi.saveMailbox(store, profile.data.emailAddress || '', tokens);
      res.redirect('/?gmail=connected');
    } catch (err) {
      res.redirect('/?gmail=error&message=' + encodeURIComponent(err.message));
    }
  });

  app.delete('/api/gmail/mailbox', requireUser, requireRole('admin'), async (req, res) => {
    const email = String(req.body?.email || req.query?.email || '').trim();
    if (!email) return res.status(400).json({ error: 'email is required' });
    const mailboxes = await gmailApi.removeMailbox(store, email);
    res.json({ ok: true, mailboxes: mailboxes.map((b) => b.email) });
  });

  app.post('/api/gmail/sync-open', requireUser, canWrite, async (req, res) => {
    const result = await gmailApi.syncOpenComplaints(store);
    res.json(result);
  });

  app.post('/api/gmail/sync/:complaintId', requireUser, canWrite, async (req, res) => {
    const complaint = await store.getComplaint(req.params.complaintId);
    if (!complaint) return res.status(404).json({ error: 'Complaint not found' });
    const result = await gmailApi.syncComplaint(store, complaint);
    res.json(result);
  });
};
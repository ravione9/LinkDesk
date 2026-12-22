const path = require('path');
const fs = require('fs');
const express = require('express');
const auth = require('./auth');
const gmailApi = require('./gmail');
const settings = require('./settings');
const { GMAIL_POLL_MS } = require('./constants');
const { computeOverview } = require('./analytics');
const mountCircuits = require('./routes/circuits');
const mountVendors = require('./routes/vendors');
const mountComplaints = require('./routes/complaints');
const mountGmail = require('./routes/gmail');
const mountMail = require('./routes/mail');
const mountSetup = require('./routes/setup');
const mountIll = require('./routes/ill');

function createApp({ store, sessionMw }) {
  const app = express();
  app.disable('x-powered-by');
  if (typeof app.set === 'function') app.set('trust proxy', 1);
  app.use(async (req, res, next) => {
    try {
      if (await settings.getCookieSecure(store)) app.set('trust proxy', 1);
    } catch (e) { /* ignore */ }
    next();
  });
  app.use(express.json({ limit: '3mb' }));
  app.use(sessionMw || ((req, res, next) => next()));
  app.use(async (req, res, next) => {
    try {
      if (req.session?.userId) req.user = (await store.getUser(req.session.userId)) || null;
    } catch (e) { /* leave anonymous */ }
    next();
  });

  app.get('/api/bootstrap', auth.requireUser, async (req, res) => {
    const complaints = await store.listComplaints();
    const circuits = await store.listCircuits();
    const vendors = await store.listVendors();
    const vendorAssets = await store.listVendorAssets();
    const illLinks = await store.listIllLinks();
    const ops = await settings.getOpsConfig(store);
    res.json({
      user: req.user,
      circuits,
      vendors,
      vendorAssets,
      illLinks,
      complaints,
      ops,
      analytics: computeOverview(complaints, circuits, ops),
      mail: {
        smtpConfigured: await settings.isSmtpConfigured(store),
        gmailConnected: !!(await gmailApi.listMailboxes(store)).length,
        defaultCc: await settings.getDefaultCcList(store),
        ccDirectory: await settings.getCcDirectory(store)
      },
      gmail: {
        configured: await settings.isGmailConfigured(store),
        connected: !!(await gmailApi.listMailboxes(store)).length,
        email: (await store.getSetting('gmailEmail')) || null,
        mailboxes: (await gmailApi.listMailboxes(store)).map((b) => b.email),
        autoSyncIntervalMs: GMAIL_POLL_MS > 0 ? GMAIL_POLL_MS : null
      }
    });
  });

  mountSetup(app, store, auth);
  auth.mountAuth(app, store);
  mountCircuits(app, store, auth);
  mountIll(app, store, auth);
  mountVendors(app, store, auth);
  mountComplaints(app, store, auth);
  mountMail(app, store, auth);
  mountGmail(app, store, auth);

  const dataDir = path.join(__dirname, '..', 'data');
  if (fs.existsSync(dataDir)) {
    app.use('/import-data', express.static(dataDir, { index: false, dotfiles: 'deny' }));
  }

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
  app.use(express.static(path.join(__dirname, '..', 'public')));
  app.use((err, req, res, next) => {
    console.error('[error]', err);
    res.status(500).json({ error: err.message || 'Server error' });
  });
  return app;
}

module.exports = { createApp };
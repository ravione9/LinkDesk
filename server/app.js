const path = require('path');
const fs = require('fs');
const zlib = require('zlib');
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
  app.use(express.json({ limit: '16mb' }));
  app.use((req, res, next) => {
    const accept = String(req.headers['accept-encoding'] || '');
    if (!/\bgzip\b/.test(accept) || typeof res.json !== 'function' || typeof res.setHeader !== 'function') return next();
    const orig = res.json.bind(res);
    res.json = (body) => {
      let payload;
      try { payload = Buffer.from(JSON.stringify(body)); } catch (e) { return orig(body); }
      if (payload.length < 4096) return orig(body);
      zlib.gzip(payload, (err, gz) => {
        if (err) return orig(body);
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Vary', 'Accept-Encoding');
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(gz);
      });
    };
    next();
  });
  app.use(sessionMw || ((req, res, next) => next()));
  app.use(async (req, res, next) => {
    try {
      if (req.session?.userId) req.user = (await store.getUser(req.session.userId)) || null;
    } catch (e) { /* leave anonymous */ }
    next();
  });

  app.get('/api/bootstrap', auth.requireUser, async (req, res) => {
    const rev = typeof store.dataRevision === 'function' ? String(await store.dataRevision() || '') : '';
    const tag = rev ? `"${rev}"` : '';
    if (tag && req.headers['if-none-match'] === tag) {
      res.status(304);
      return res.end();
    }
    const [complaints, circuits, vendors, vendorAssets, illLinks, ops, mailboxes, gmailEmail, smtpConfigured, gmailConfigured, defaultCc, ccDirectory, smtpCfg] = await Promise.all([
      store.listComplaints(),
      store.listCircuits(),
      store.listVendors(),
      store.listVendorAssets(),
      store.listIllLinks(),
      settings.getOpsConfig(store),
      gmailApi.listMailboxes(store),
      store.getSetting('gmailEmail'),
      settings.isSmtpConfigured(store),
      settings.isGmailConfigured(store),
      settings.getDefaultCcList(store),
      settings.getCcDirectory(store),
      settings.getSmtpConfig(store)
    ]);
    if (typeof res.setHeader === 'function') {
      if (tag) res.setHeader('ETag', tag);
      res.setHeader('Cache-Control', 'no-store');
    }
    res.json({
      rev,
      user: req.user,
      circuits,
      vendors,
      vendorAssets,
      illLinks,
      complaints,
      ops,
      analytics: computeOverview(complaints, circuits, ops),
      mail: {
        smtpConfigured,
        gmailConnected: !!mailboxes.length,
        fromEmail: smtpCfg.fromEmail || mailboxes[0]?.email || null,
        fromName: smtpCfg.fromName || '',
        defaultCc,
        ccDirectory
      },
      gmail: {
        configured: gmailConfigured,
        connected: !!mailboxes.length,
        email: gmailEmail || null,
        mailboxes: mailboxes.map((b) => b.email),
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